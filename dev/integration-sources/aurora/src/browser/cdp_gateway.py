"""Gateway CDP persistente y compartido por todo Aurora.

El gateway se conecta al websocket del *browser target* una sola vez y usa
Target.attachToTarget(flatten=True) para multiplexar páginas, iframes, workers y
el sidepanel.  Los consumidores no deben abrir su propio websocket CDP.
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import weakref
from dataclasses import dataclass
from typing import Any

import httpx
import websockets

log = logging.getLogger("aurora.browser.cdp")


class CdpError(RuntimeError):
    def __init__(self, message: str, *, code: int | None = None, data: Any = None):
        super().__init__(message)
        self.code = code
        self.data = data


@dataclass(frozen=True)
class CdpSession:
    target_id: str
    session_id: str


class CdpGateway:
    """Una conexión CDP del navegador, segura para callers concurrentes."""

    def __init__(self, http_base: str | None = None) -> None:
        self.http_base = (http_base or os.getenv("AURORA_CDP_URL") or "http://127.0.0.1:9222").rstrip("/")
        self._ws = None
        self._reader: asyncio.Task | None = None
        self._connect_lock = asyncio.Lock()
        self._send_lock = asyncio.Lock()
        self._next_id = 0
        self._pending: dict[int, asyncio.Future] = {}
        self._sessions: dict[str, str] = {}
        self._session_targets: dict[str, str] = {}
        # A waiter/holder retains its lock; idle target IDs do not accumulate.
        self._session_locks: weakref.WeakValueDictionary = weakref.WeakValueDictionary()
        self._events: set[asyncio.Queue] = set()
        self._target_cleanup: set = set()
        self._generation = 0

    @property
    def connected(self) -> bool:
        return self._ws is not None and self._reader is not None and not self._reader.done()

    async def _discover_ws(self) -> str:
        async with httpx.AsyncClient(timeout=3.0, trust_env=False) as client:
            response = await client.get(f"{self.http_base}/json/version")
            response.raise_for_status()
            url = str(response.json().get("webSocketDebuggerUrl") or "")
        if not url:
            raise CdpError(f"CDP {self.http_base} no publicó webSocketDebuggerUrl")
        return url.replace("localhost", "127.0.0.1")

    async def connect(self) -> None:
        if self.connected:
            return
        async with self._connect_lock:
            if self.connected:
                return
            await self._close_transport("reconexión CDP")
            ws_url = await self._discover_ws()
            self._ws = await websockets.connect(
                ws_url,
                origin=self.http_base,
                proxy=None,
                open_timeout=5,
                close_timeout=2,
                ping_interval=20,
                ping_timeout=10,
                max_size=None,
                max_queue=256,
            )
            self._generation += 1
            generation = self._generation
            self._reader = asyncio.create_task(
                self._read_loop(generation), name=f"aurora-cdp-reader:{generation}",
            )
            try:
                await self.request("Target.setDiscoverTargets", {"discover": True}, _retry=False)
            except BaseException:
                await self._close_transport("falló inicialización CDP")
                raise
            log.info("CDP gateway conectado a %s", ws_url)

    async def _read_loop(self, generation: int) -> None:
        ws = self._ws
        reason = "CDP desconectado"
        try:
            async for raw in ws:
                message = json.loads(raw)
                response_id = message.get("id")
                if response_id is not None:
                    future = self._pending.pop(int(response_id), None)
                    if future and not future.done():
                        if message.get("error"):
                            error = message["error"]
                            future.set_exception(CdpError(
                                str(error.get("message") or error),
                                code=error.get("code"), data=error.get("data"),
                            ))
                        else:
                            future.set_result(message.get("result") or {})
                    continue
                self._track_event(message)
                for queue in tuple(self._events):
                    with contextlib.suppress(asyncio.QueueFull):
                        queue.put_nowait(message)
        except asyncio.CancelledError:
            reason = "CDP cerrado"
            raise
        except Exception as exc:  # noqa: BLE001
            reason = f"CDP desconectado: {exc}"
            log.warning(reason)
        finally:
            with contextlib.suppress(Exception):
                await ws.close()
            if generation == self._generation:
                self._ws = None
                self._reader = None
                self._sessions.clear()
                self._session_targets.clear()
                self._release_results(None)
                self._fail_pending(reason)

    def _track_event(self, message: dict) -> None:
        method, params = message.get("method"), message.get("params") or {}
        if method == "Target.detachedFromTarget":
            session_id = str(params.get("sessionId") or "")
            target_id = self._session_targets.pop(session_id, "")
            if target_id and self._sessions.get(target_id) == session_id:
                self._sessions.pop(target_id, None)
                self._release_results(target_id)
        elif method == "Target.targetDestroyed":
            target_id = str(params.get("targetId") or "")
            session_id = self._sessions.pop(target_id, "")
            if session_id:
                self._session_targets.pop(session_id, None)
            self._release_results(target_id)

    def add_target_cleanup(self, callback) -> None:
        self._target_cleanup.add(callback)

    def target_for_session(self, session_id: str | None) -> str | None:
        return self._session_targets.get(str(session_id or ""))

    def _release_results(self, target_id: str | None) -> None:
        for callback in self._target_cleanup:
            try:
                callback(target_id)
            except Exception:
                log.exception("CDP result cleanup failed")

    def _fail_pending(self, reason: str) -> None:
        pending, self._pending = self._pending, {}
        for future in pending.values():
            if not future.done():
                future.set_exception(CdpError(reason))

    async def _close_transport(self, reason: str) -> None:
        ws, reader = self._ws, self._reader
        self._ws = None
        self._reader = None
        self._generation += 1
        self._sessions.clear()
        self._session_targets.clear()
        self._release_results(None)
        self._fail_pending(reason)
        if reader and reader is not asyncio.current_task():
            reader.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await reader
        if ws:
            with contextlib.suppress(Exception):
                await ws.close()

    async def close(self) -> None:
        async with self._connect_lock:
            await self._close_transport("Aurora cerró el CDP gateway")
        for queue in tuple(self._events):
            self.unsubscribe(queue)

    async def request(
        self,
        method: str,
        params: dict | None = None,
        *,
        session_id: str | None = None,
        timeout: float = 30,
        _retry: bool = True,
    ) -> dict:
        if not method or "." not in method:
            raise ValueError("method debe ser un comando CDP completo, por ejemplo Page.captureScreenshot")
        if not self.connected:
            await self.connect()
        loop = asyncio.get_running_loop()
        future = loop.create_future()
        send_error: Exception | None = None
        request_id = None
        try:
            async with self._send_lock:
                self._next_id += 1
                request_id = self._next_id
                self._pending[request_id] = future
                payload: dict[str, Any] = {"id": request_id, "method": method, "params": params or {}}
                if session_id:
                    payload["sessionId"] = session_id
                try:
                    await self._ws.send(json.dumps(payload, ensure_ascii=False))
                except Exception as exc:  # noqa: BLE001
                    self._pending.pop(request_id, None)
                    send_error = exc
            if send_error is not None:
                await self._close_transport("falló el envío CDP")
                # Una sesión flatten deja de existir al reconectar.
                if _retry and not session_id:
                    return await self.request(method, params, timeout=timeout, _retry=False)
                raise CdpError(f"falló el envío de {method}: {send_error}") from send_error
            return await asyncio.wait_for(future, timeout=max(0.1, min(float(timeout), 300.0)))
        except asyncio.TimeoutError as exc:
            raise CdpError(f"timeout esperando {method}") from exc
        finally:
            # Includes cancellation during send, lock acquisition or response wait.
            if request_id is not None:
                self._pending.pop(request_id, None)
            if not future.done():
                future.cancel()

    async def targets(self) -> list[dict]:
        result = await self.request("Target.getTargets")
        return list(result.get("targetInfos") or [])

    async def attach(self, target_id: str) -> CdpSession:
        target_id = str(target_id or "").strip()
        if not target_id:
            raise ValueError("Falta target_id")
        lock = self._session_locks.setdefault(target_id, asyncio.Lock())
        async with lock:
            cached = self._sessions.get(target_id)
            if cached:
                return CdpSession(target_id, cached)
            result = await self.request("Target.attachToTarget", {"targetId": target_id, "flatten": True})
            session_id = str(result.get("sessionId") or "")
            if not session_id:
                raise CdpError("Target.attachToTarget no devolvió sessionId")
            self._sessions[target_id] = session_id
            self._session_targets[session_id] = target_id
            return CdpSession(target_id, session_id)

    async def detach(self, *, target_id: str | None = None, session_id: str | None = None) -> None:
        if not session_id and target_id:
            session_id = self._sessions.get(str(target_id))
        if not session_id:
            return
        await self.request("Target.detachFromTarget", {"sessionId": session_id})
        target = self._session_targets.pop(session_id, "")
        if target:
            self._sessions.pop(target, None)
            self._release_results(target)

    async def call(
        self, method: str, params: dict | None = None, *,
        target_id: str | None = None, session_id: str | None = None,
        timeout: float = 30,
    ) -> dict:
        if not target_id or session_id:
            return await self.request(method, params, session_id=session_id, timeout=timeout)
        session_id = (await self.attach(target_id)).session_id
        try:
            return await self.request(method, params, session_id=session_id, timeout=timeout)
        except CdpError as exc:
            message = str(exc).lower()
            if not any(mark in message for mark in (
                "session", "disconnected", "connection", "closed", "falló el envío",
            )):
                raise
            self._sessions.pop(target_id, None)
            self._session_targets.pop(session_id, None)
            fresh = await self.attach(target_id)
            return await self.request(method, params, session_id=fresh.session_id, timeout=timeout, _retry=False)

    async def batch(self, calls: list[dict], *, mode: str = "parallel") -> list[dict]:
        async def one(index: int, spec: dict) -> dict:
            try:
                result = await self.call(
                    str(spec.get("method") or ""), spec.get("params") or {},
                    target_id=spec.get("target_id") or spec.get("targetId"),
                    session_id=spec.get("session_id") or spec.get("sessionId"),
                    timeout=spec.get("timeout") or 30,
                )
                return {"index": index, "id": spec.get("id"), "ok": True, "result": result}
            except Exception as exc:  # noqa: BLE001
                return {"index": index, "id": spec.get("id"), "ok": False, "error": str(exc)}

        if mode == "sequence":
            return [await one(index, spec) for index, spec in enumerate(calls)]
        if mode != "parallel":
            raise ValueError("mode debe ser parallel o sequence")
        return list(await asyncio.gather(*(one(index, spec) for index, spec in enumerate(calls))))

    def subscribe(self, max_queue: int = 1000) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=max(1, min(1000, int(max_queue))))
        self._events.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue) -> None:
        self._events.discard(queue)
        while not queue.empty():
            queue.get_nowait()

    def status(self) -> dict:
        return {
            "connected": self.connected,
            "endpoint": self.http_base,
            "sessions": len(self._sessions),
            "pending": len(self._pending),
            "subscribers": len(self._events),
            "generation": self._generation,
        }


gateway = CdpGateway()

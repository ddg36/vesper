"""API autenticada del CDP Gateway central de Aurora."""
from __future__ import annotations

import asyncio
import contextlib

from litestar import get, post, websocket
from litestar.connection import Request, WebSocket

from mcp.approvals import request_approval

from .cdp_gateway import CdpError, gateway


def _error(exc: Exception) -> dict:
    result = {"ok": False, "error": str(exc)}
    if isinstance(exc, CdpError):
        result["cdp_error"] = {"code": exc.code, "data": exc.data}
    return result


async def _authorized(request: Request, name: str, arguments: dict) -> bool:
    return await request_approval(
        name, arguments, usuario_id=getattr(request.state, "usuario_id", None), timeout=120,
    )


@get("/browser/cdp/status")
async def cdp_status() -> dict:
    status = gateway.status()
    if not status["connected"]:
        try:
            await gateway.connect()
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, **gateway.status(), "error": str(exc)}
    return {"ok": True, **gateway.status()}


@get("/browser/cdp/targets")
async def cdp_targets() -> dict:
    try:
        return {"ok": True, "targets": await gateway.targets(), **gateway.status()}
    except Exception as exc:  # noqa: BLE001
        return _error(exc)


@post("/browser/cdp/attach")
async def cdp_attach(request: Request, data: dict) -> dict:
    if not await _authorized(request, "aurora.cdp.attach", {
        "target_id": data.get("target_id") or data.get("targetId"),
    }):
        return {"ok": False, "blocked": True, "approval_required": True}
    try:
        session = await gateway.attach(data.get("target_id") or data.get("targetId"))
        return {"ok": True, "target_id": session.target_id, "session_id": session.session_id}
    except Exception as exc:  # noqa: BLE001
        return _error(exc)


@post("/browser/cdp/detach")
async def cdp_detach(request: Request, data: dict) -> dict:
    if not await _authorized(request, "aurora.cdp.detach", {
        "target_id": data.get("target_id") or data.get("targetId"),
        "session_id": data.get("session_id") or data.get("sessionId"),
    }):
        return {"ok": False, "blocked": True, "approval_required": True}
    try:
        await gateway.detach(
            target_id=data.get("target_id") or data.get("targetId"),
            session_id=data.get("session_id") or data.get("sessionId"),
        )
        return {"ok": True}
    except Exception as exc:  # noqa: BLE001
        return _error(exc)


@post("/browser/cdp/call")
async def cdp_call(request: Request, data: dict) -> dict:
    method = str(data.get("method") or "")
    approval_args = {
        "method": method,
        "target_id": data.get("target_id") or data.get("targetId"),
        "params": data.get("params") or {},
    }
    if not await _authorized(request, "aurora.cdp.call", approval_args):
        return {"ok": False, "blocked": True, "approval_required": True,
                "error": "La política de tools bloqueó la llamada CDP."}
    try:
        result = await gateway.call(
            method, data.get("params") or {},
            target_id=data.get("target_id") or data.get("targetId"),
            session_id=data.get("session_id") or data.get("sessionId"),
            timeout=data.get("timeout") or 30,
        )
        return {"ok": True, "result": result}
    except Exception as exc:  # noqa: BLE001
        return _error(exc)


@post("/browser/cdp/batch")
async def cdp_batch(request: Request, data: dict) -> dict:
    calls = data.get("calls")
    if not isinstance(calls, list) or not calls:
        return {"ok": False, "error": "calls debe ser una lista no vacía"}
    approval_args = {
        "mode": data.get("mode") or "parallel",
        "calls": [{"id": item.get("id"), "method": item.get("method"),
                   "target_id": item.get("target_id") or item.get("targetId")}
                  for item in calls if isinstance(item, dict)],
    }
    if not await _authorized(request, "aurora.cdp.batch", approval_args):
        return {"ok": False, "blocked": True, "approval_required": True,
                "error": "La política de tools bloqueó el batch CDP."}
    try:
        results = await gateway.batch(calls, mode=str(data.get("mode") or "parallel"))
        return {"ok": all(item["ok"] for item in results), "results": results}
    except Exception as exc:  # noqa: BLE001
        return _error(exc)


@websocket("/browser/cdp/events")
async def cdp_events(socket: WebSocket) -> None:
    """Transmite eventos CDP completos; el cliente puede filtrar por prefijo."""
    await socket.accept()
    prefixes = tuple(filter(None, str(socket.query_params.get("methods", "")).split(",")))
    queue = gateway.subscribe()
    event_task = receive_task = None
    try:
        await gateway.connect()
        while True:
            event_task = asyncio.create_task(queue.get())
            receive_task = asyncio.create_task(socket.receive_text())
            done, pending = await asyncio.wait(
                {event_task, receive_task}, return_when=asyncio.FIRST_COMPLETED,
            )
            for task in pending:
                task.cancel()
            for task in pending:
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task
            if receive_task in done:
                # Cualquier mensaje del cliente actúa como ping; una
                # desconexión levanta excepción y sale por el finally.
                receive_task.result()
                continue
            event = event_task.result()
            if prefixes and not str(event.get("method") or "").startswith(prefixes):
                continue
            await socket.send_json(event)
    except Exception:
        pass
    finally:
        for task in (event_task, receive_task):
            if task is not None:
                task.cancel()
        for task in (event_task, receive_task):
            if task is not None:
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task
        gateway.unsubscribe(queue)


CDP_GATEWAY_ROUTES = [
    cdp_status, cdp_targets, cdp_attach, cdp_detach, cdp_call, cdp_batch, cdp_events,
]

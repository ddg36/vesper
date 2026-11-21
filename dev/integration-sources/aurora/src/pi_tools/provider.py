
from __future__ import annotations

import asyncio
import inspect
import json
import logging
import os
import pathlib
import sys
import time
import uuid

import pi_config as config
from runtime_discovery import find_node
from terminal_mirror import BashMirror

log = logging.getLogger("aurora.pi-tools")
HOST = pathlib.Path(__file__).with_name("pi-tool-host.mjs")
REQUEST_TIMEOUT = 15 * 60
JSONL_STREAM_LIMIT = 64 * 1024 * 1024


class PiToolExecutionError(RuntimeError):
    pass


class PiToolProvider:
    def __init__(self) -> None:
        self.process: asyncio.subprocess.Process | None = None
        self.pending: dict[str, asyncio.Future] = {}
        self.pending_meta: dict[str, dict] = {}
        self.updates: dict[str, dict] = {}
        self.update_callbacks: dict[str, object] = {}
        self.start_lock = asyncio.Lock()
        self.writer_lock = asyncio.Lock()
        self.reader_task: asyncio.Task | None = None
        self.stderr_task: asyncio.Task | None = None
        self.ready = asyncio.Event()
        self.generation = 0
        self.startup_error = ""
        self.startup_stderr: list[str] = []

    def _fail_pending(self, error: Exception) -> None:
        for future in self.pending.values():
            if not future.done():
                future.set_exception(error)
        self.pending.clear()
        self.pending_meta.clear()
        self.updates.clear()
        self.update_callbacks.clear()

    def _runtime(self) -> str:
        configured = str(config.RUNTIME or "")
        if configured and pathlib.Path(configured).exists():
            return configured
        runtime = find_node()
        if runtime:
            return runtime
        raise RuntimeError(
            "Node.js o Bun no encontrado. Instalalo desde https://nodejs.org "
            "o configurá [pi] runtime en user/config/llm.toml."
        )

    def _sdk_path(self) -> str:
        configured = os.environ.get("AURORA_PI_SDK")
        if configured and pathlib.Path(configured).exists():
            return configured
        return ""

    async def ensure_started(self) -> None:
        if self.process and self.process.returncode is None and self.ready.is_set():
            return
        async with self.start_lock:
            if self.process and self.process.returncode is None and self.ready.is_set():
                return
            await self._stop_process()
            self.ready.clear()
            self.startup_error = ""
            self.startup_stderr.clear()
            env = {
                **os.environ,
                "AURORA_PI_TOOL_CWD": str(config.CWD),
                "AURORA_BG_PYTHON": sys.executable,
            }
            sdk_path = self._sdk_path()
            if sdk_path:
                env["AURORA_PI_SDK"] = sdk_path
            else:
                env.pop("AURORA_PI_SDK", None)
            self.process = await asyncio.create_subprocess_exec(
                self._runtime(), str(HOST),
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=env,
                limit=JSONL_STREAM_LIMIT,
            )
            self.generation += 1
            generation = self.generation
            self.reader_task = asyncio.create_task(self._read_stdout(generation), name="pi-tool-host:stdout")
            self.stderr_task = asyncio.create_task(self._read_stderr(generation), name="pi-tool-host:stderr")
            ready_task = asyncio.create_task(self.ready.wait())
            exit_task = asyncio.create_task(self.process.wait())
            try:
                done, _ = await asyncio.wait(
                    {ready_task, exit_task}, timeout=30,
                    return_when=asyncio.FIRST_COMPLETED,
                )
                if ready_task in done and ready_task.result():
                    return
                if exit_task in done:
                    code = exit_task.result()
                    if self.stderr_task:
                        try:
                            await asyncio.wait_for(asyncio.shield(self.stderr_task), 0.5)
                        except (asyncio.TimeoutError, asyncio.CancelledError):
                            pass
                    detail = self.startup_error or "\n".join(self.startup_stderr[-8:])
                    suffix = f": {detail}" if detail else ""
                    raise RuntimeError(f"Pi Tool Host terminó antes de ready (exit {code}){suffix}.")
                detail = self.startup_error or "\n".join(self.startup_stderr[-8:])
                suffix = f": {detail}" if detail else ""
                raise RuntimeError(f"Pi Tool Host no anunció ready en 30s{suffix}.")
            finally:
                for task in (ready_task, exit_task):
                    if not task.done():
                        task.cancel()
                if not self.ready.is_set() and self.process:
                    await self._stop_process()

    async def _read_stdout(self, generation: int) -> None:
        assert self.process and self.process.stdout
        failure: Exception | None = None
        try:
            while generation == self.generation:
                raw = await self.process.stdout.readline()
                if not raw:
                    break
                try:
                    message = json.loads(raw)
                except Exception:
                    log.error("Pi Tool Host emitió stdout no JSON: %r", raw[:500])
                    continue
                if message.get("event") == "ready":
                    self.ready.set()
                    continue
                if message.get("event") == "bg_finished":
                    task = message.get("task") or {}
                    try:
                        from .bg_notifications import record_completion
                        await asyncio.to_thread(record_completion, task)
                    except Exception:
                        log.exception("Failed to persist background completion %s", task.get("taskId"))
                    continue
                if message.get("fatal"):
                    self.startup_error = str(message.get("error") or "Pi Tool Host reportó un error fatal")
                    continue
                request_id = str(message.get("id") or "")
                if message.get("event") == "update":
                    update = message.get("result") or {}
                    self.updates[request_id] = update
                    callback = self.update_callbacks.get(request_id)
                    if callback:
                        callback_result = callback(update)
                        if inspect.isawaitable(callback_result):
                            await callback_result
                    continue
                future = self.pending.pop(request_id, None)
                self.pending_meta.pop(request_id, None)
                if future and not future.done():
                    future.set_result(message)
        except Exception as exc:
            failure = exc
            log.exception("Falló el lector JSONL de Pi Tool Host: %s", exc)
        finally:
            if generation == self.generation:
                detail = f": {failure}" if failure else ""
                error = RuntimeError(f"Pi Tool Host terminó inesperadamente{detail}.")
                self._fail_pending(error)
                self.ready.clear()

    async def _read_stderr(self, generation: int) -> None:
        assert self.process and self.process.stderr
        while generation == self.generation:
            raw = await self.process.stderr.readline()
            if not raw:
                return
            line = raw.decode(errors="replace").rstrip()
            self.startup_stderr.append(line)
            if len(self.startup_stderr) > 40:
                del self.startup_stderr[:-40]
            log.warning("[pi-tool-host] %s", line)

    async def request(
        self, method: str, *, on_update=None, timeout_s: float | None = None, **payload,
    ) -> dict:
        await self.ensure_started()
        assert self.process and self.process.stdin
        request_id = uuid.uuid4().hex
        future = asyncio.get_running_loop().create_future()
        self.pending[request_id] = future
        owner = payload.get("owner") if isinstance(payload.get("owner"), dict) else {}
        self.pending_meta[request_id] = {
            "method": method,
            "tool": str(payload.get("tool") or ""),
            "call_id": str(payload.get("callId") or ""),
            "owner": dict(owner),
            "started_at": time.time(),
        }
        if on_update:
            self.update_callbacks[request_id] = on_update
        message = {"id": request_id, "method": method, **payload}
        try:
            async with self.writer_lock:
                self.process.stdin.write((json.dumps(message, ensure_ascii=False) + "\n").encode())
                await self.process.stdin.drain()
            try:
                response = await asyncio.wait_for(future, timeout_s or REQUEST_TIMEOUT)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                # El forward del cancel al host DEBE completar aunque nos estén
                # cancelando: si el write+drain del {"method":"cancel"} no llega,
                # el host nunca hace controller.abort() y el proceso hijo
                # (p.ej. bash con python leyendo stdin) queda huérfano corriendo.
                # shield mantiene vivo el forward; lo esperamos absorbiendo
                # re-cancelaciones, con un tope para no colgarnos nosotros.
                forward = asyncio.ensure_future(self._cancel_request(request_id))
                for _ in range(5):
                    if forward.done():
                        break
                    try:
                        await asyncio.wait({forward}, timeout=1)
                    except asyncio.CancelledError:
                        continue
                raise
        finally:
            self.pending.pop(request_id, None)
            self.pending_meta.pop(request_id, None)
            self.updates.pop(request_id, None)
            self.update_callbacks.pop(request_id, None)
        if not response.get("ok"):
            raise PiToolExecutionError(response.get("error") or "Pi Tool Host rechazó la ejecución.")
        return response.get("result") or {}

    async def _cancel_request(self, target_id: str) -> bool:
        process = self.process
        if not target_id or not process or process.returncode is not None or not process.stdin:
            return False
        message = {
            "id": f"cancel-{uuid.uuid4().hex}",
            "method": "cancel",
            "targetId": target_id,
        }
        try:
            async with self.writer_lock:
                process.stdin.write((json.dumps(message, ensure_ascii=False) + "\n").encode())
                await process.stdin.drain()
            return True
        except (BrokenPipeError, ConnectionError, RuntimeError):
            return False

    async def _stop_process(self) -> None:
        process = self.process
        self.process = None
        self.generation += 1
        if self.pending:
            self._fail_pending(RuntimeError("Pi Tool Host fue reiniciado durante la ejecución."))
        if not process or process.returncode is not None:
            return
        if process.stdin:
            process.stdin.close()
        try:
            await asyncio.wait_for(process.wait(), 3)
        except asyncio.TimeoutError:
            process.kill()
            await process.wait()

    async def shutdown(self) -> None:
        async with self.start_lock:
            await self._stop_process()

    def status(self) -> dict:
        now = time.time()
        active = []
        for request_id, meta in self.pending_meta.items():
            owner = meta.get("owner") if isinstance(meta.get("owner"), dict) else {}
            active.append({
                "request_id": request_id,
                "call_id": meta.get("call_id") or None,
                "method": meta.get("method") or "",
                "tool": meta.get("tool") or "",
                "elapsed_s": round(max(0.0, now - float(meta.get("started_at") or now)), 3),
                "owner": {
                    key: owner.get(key) for key in (
                        "browserInstanceId", "windowId", "tabId", "frameId",
                        "instancia", "conversation", "ciclo",
                    ) if owner.get(key) is not None
                },
            })
        return {
            "ready": bool(self.process and self.process.returncode is None and self.ready.is_set()),
            "pid": self.process.pid if self.process and self.process.returncode is None else None,
            "pending": len(self.pending),
            "active": active,
            "generation": self.generation,
        }


_provider = PiToolProvider()


async def catalog() -> dict:
    return await _provider.request("catalog", timeout_s=30)


async def skills(
    action: str = "list", *, name: str | None = None, query: str | None = None,
) -> dict:
    payload: dict = {"action": action}
    if name:
        payload["name"] = name
    if query:
        payload["query"] = query
    return await _provider.request("skills", timeout_s=30, **payload)


async def warmup() -> dict:
    await _provider.ensure_started()
    return _provider.status()


async def bg_start(command: str, *, session_key: str | None = None, conversation_url: str | None = None) -> dict:
    return await _provider.request("bg_start", timeout_s=15, command=command,
                                   sessionKey=session_key or "anon", conversationUrl=conversation_url)


async def bg_list() -> dict:
    return await _provider.request("bg_list", timeout_s=15)


async def process_status(*, task_id: str | None = None, session_key: str | None = None) -> dict:
    payload: dict = {}
    if task_id:
        payload["taskId"] = task_id
    if session_key:
        payload["sessionKey"] = session_key
    return await _provider.request("process_status", timeout_s=15, **payload)


async def process_output(task_id: str, *, offset: int = 0, session_key: str | None = None) -> dict:
    return await _provider.request("process_output", timeout_s=15,
                                   taskId=task_id, offset=offset, sessionKey=session_key or "anon")


async def process_kill(task_id: str, *, session_key: str | None = None) -> dict:
    return await _provider.request("process_kill", timeout_s=15, taskId=task_id, sessionKey=session_key or "anon")


async def process_kill_session(session_key: str) -> dict:
    return await _provider.request("process_kill_session", timeout_s=15, sessionKey=session_key)


def _legacy_view(native: dict, *, tool: str | None = None) -> dict:
    content = native.get("content") if isinstance(native, dict) else []
    content = content if isinstance(content, list) else []
    texts = [
        str(item.get("text") or "")
        for item in content
        if isinstance(item, dict) and item.get("type") == "text"
    ]
    non_text = [
        item for item in content
        if isinstance(item, dict) and item.get("type") != "text"
    ]
    images = [item for item in non_text if item.get("type") == "image"]
    result = {
        "ok": True,
        "is_error": False,
        "output": "\n".join(filter(None, texts)) or ("[Imagen devuelta por read]" if images else "(sin salida)"),
    }
    details = native.get("details") if isinstance(native, dict) else None
    if isinstance(details, dict) and tool == "edit":
        details = {
            key: value for key, value in details.items()
            if key not in {"diff", "patch"}
        }
    if details:
        result["details"] = details
    if non_text:
        result["content"] = non_text
    if images:
        first = images[0]
        data = str(first.get("data") or "")
        mime = str(first.get("mimeType") or first.get("mime_type") or "image/png")
        if data:
            result.update({"is_image": True, "image": f"data:{mime};base64,{data}"})
    return result


async def execute(
    tool: str, args: dict, *, call_id: str | None = None,
    owner: dict | None = None, on_update=None,
) -> dict:
    mirror = None
    try:
        effective_args = dict(args or {})
        if tool == "bash" and effective_args.get("timeout") is None:
            effective_args["timeout"] = 150
        if tool == "bash":
            mirror = BashMirror(str(effective_args.get("command") or ""), owner)
            on_update = mirror.wrap(on_update)
        tool_timeout = effective_args.get("timeout") if tool == "bash" else None
        request_timeout = (
            min(REQUEST_TIMEOUT, max(30.0, float(tool_timeout) + 30.0))
            if tool_timeout is not None else 180.0
        )
        native = await _provider.request(
            "execute", tool=tool, args=effective_args, callId=call_id, owner=owner or {},
            on_update=on_update, timeout_s=request_timeout,
        )
        vista = _legacy_view(native, tool=tool)
        if mirror:
            mirror.finish(vista)
        return vista
    except asyncio.CancelledError:
        if mirror:
            mirror.finish({}, cancelled=True)
        raise
    except Exception as exc:
        if isinstance(exc, PiToolExecutionError):
            log.debug("execute(%r) rechazado: %s", tool, exc)
        else:
            log.exception("execute(%r) falló", tool)
        detail = str(exc) or f"{type(exc).__name__} sin mensaje — ver log del servidor para el traceback completo."
        failure = {
            "ok": False,
            "is_error": True,
            "output": f"Error de {tool}: {detail}",
        }
        if mirror:
            mirror.finish(failure)
        return failure


def health() -> dict:
    return _provider.status()


async def shutdown() -> None:
    await _provider.shutdown()

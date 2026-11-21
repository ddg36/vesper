
import asyncio
import json
import logging
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from litestar import get, post, websocket
from litestar.connection import Request, WebSocket
from litestar.response import Response, Stream

from db.connection import get_db
from db.auth import usuario_id_for_token

log = logging.getLogger("aurora.ext")

_sessions: dict[str, "ExtSession"] = {}
_pending:  dict[str, asyncio.Future] = {}
_SERVER_RUNTIME_ID = uuid.uuid4().hex

_active_tab: dict = {}
_active_tabs: dict[tuple[int | None, str, int | None], dict] = {}
_tab_subscribers: set[asyncio.Queue] = set()


@dataclass
class ExtSession:
    socket: WebSocket
    session_id: str
    extension_id: str | None = None
    browser_instance_id: str | None = None
    extensions: list[str] = field(default_factory=list)
    usuario_id: int | None = None
    connected_at: float = field(default_factory=time.monotonic)
    last_seen_at: float = field(default_factory=time.monotonic)

    async def send(self, msg: dict) -> None:
        await self.socket.send_data(json.dumps(msg))

    async def cmd(self, cmd: str, params: dict | None = None, timeout: float = 10.0) -> Any:
        req_id = f"{self.session_id}:{uuid.uuid4().hex}"
        loop = asyncio.get_event_loop()
        fut: asyncio.Future = loop.create_future()
        _pending[req_id] = fut
        try:
            await self.send({"id": req_id, "type": "EXT_CMD", "cmd": cmd, "params": params or {}})
            return await asyncio.wait_for(fut, timeout=timeout)
        except asyncio.TimeoutError:
            raise TimeoutError(f"ext cmd {cmd!r} timeout")
        finally:
            _pending.pop(req_id, None)



def list_ext_sessions(*, usuario_id: int | None = None) -> list[ExtSession]:
    sessions = list(_sessions.values())
    if usuario_id is not None:
        sessions = [item for item in sessions if item.usuario_id == usuario_id]
    return sessions

def get_active_session(
    *, usuario_id: int | None = None, browser_instance_id: str | None = None,
    session_id: str | None = None,
) -> ExtSession | None:
    sessions = list_ext_sessions(usuario_id=usuario_id)
    if session_id:
        sessions = [item for item in sessions if item.session_id == session_id]
    if browser_instance_id:
        sessions = [item for item in sessions if item.browser_instance_id == browser_instance_id]
    if not sessions:
        return None

    newest_by_browser: dict[str, ExtSession] = {}
    for item in sessions:
        key = item.browser_instance_id or f"session:{item.session_id}"
        previous = newest_by_browser.get(key)
        if previous is None or item.connected_at > previous.connected_at:
            newest_by_browser[key] = item
    candidates = list(newest_by_browser.values())
    if len(candidates) > 1:
        ids = ", ".join(sorted(item.browser_instance_id or item.session_id for item in candidates))
        raise RuntimeError(f"Hay varios navegadores Aurora conectados ({ids}); indica browser_instance_id")
    return candidates[0]


async def ext_cmd(
    cmd: str, params: dict | None = None, timeout: float = 10.0, *,
    usuario_id: int | None = None, browser_instance_id: str | None = None,
    session_id: str | None = None,
) -> Any:
    if usuario_id is not None:
        db = await get_db()
        async with db.execute("SELECT es_sistema FROM usuarios WHERE id = ?", (usuario_id,)) as cur:
            row = await cur.fetchone()
        if row and row["es_sistema"]:
            usuario_id = None
    sess = get_active_session(
        usuario_id=usuario_id, browser_instance_id=browser_instance_id, session_id=session_id,
    )
    if not sess:
        from browser.cdp_gateway import gateway
        cdp_ok = gateway.connected
        if not cdp_ok:
            try:
                await gateway.connect()
                cdp_ok = gateway.connected
            except Exception:
                pass
        if cdp_ok:
            raise RuntimeError(
                "CDP está conectado pero la extensión WebSocket no está conectada a Aurora. "
                "Verifica que la extensión del browser está activa y conectada al servidor."
            )
        raise RuntimeError(
            "No hay navegador con Aurora conectado (ni CDP ni extensión WebSocket). "
            "Arranca el browser con --remote-debugging-port=9222 y asegúrate de que la extensión está activa."
        )
    return await sess.cmd(cmd, params, timeout)


def get_active_tab() -> dict:
    return dict(_active_tab)



@websocket("/ext/ws")
async def ext_ws(socket: WebSocket) -> None:
    session_id = str(uuid.uuid4())[:8]
    sess = ExtSession(socket=socket, session_id=session_id)
    await socket.accept()
    _sessions[session_id] = sess
    log.info("ext connect session=%s", session_id)

    try:
        while True:
            raw = await socket.receive_data(mode="text")
            sess.last_seen_at = time.monotonic()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue

            mtype = msg.get("type")

            if mtype == "EXT_PING":
                await sess.send({
                    "type": "EXT_PONG",
                    "ts": msg.get("ts"),
                    "generation": msg.get("generation"),
                })
                continue

            if mtype == "EXT_HELLO":
                sess.extension_id = msg.get("extensionId")
                sess.browser_instance_id = msg.get("browserInstanceId") or sess.session_id
                sess.extensions   = msg.get("extensions", [])
                token = msg.get("token")
                usuario_id = None
                if token:
                    try:
                        usuario_id = await usuario_id_for_token(token)
                        if usuario_id is not None:
                            sess.usuario_id = usuario_id
                    except Exception as e:
                        log.warning("ext hello token lookup error: %s", e)
                ack = {"type": "EXT_ACK", "ok": True, "serverRuntimeId": _SERVER_RUNTIME_ID}
                if usuario_id:
                    ack["usuario_id"] = usuario_id
                    ack["token"] = token
                    ack["serverUrl"] = "http://localhost:7779"
                await sess.send(ack)
                log.info("ext hello extId=%s uid=%s ext=%s", sess.extension_id, usuario_id, sess.extensions)
                continue

            if mtype == "EXT_RESULT":
                req_id = msg.get("id")
                fut = _pending.get(req_id)
                if fut and not fut.done():
                    if msg.get("ok"):
                        fut.set_result(msg.get("data"))
                    else:
                        fut.set_exception(RuntimeError(msg.get("error", "ext error")))
                await sess.send({"type": "EXT_RESULT_ACK", "id": req_id})
                continue

            if mtype == "EXT_PUSH_CAPTURE":
                await sess.send({"type": "EXT_CAPTURE_ACK", "id": msg.get("id")})
                log.info("ext push capture tipo=%s (guardado via /db/ext-capturas)", msg.get("data", {}).get("tipo"))
                continue

            if mtype == "EXT_TAB_CHANGE":
                _update_active_tab(msg.get("data", {}), sess.usuario_id, sess.browser_instance_id)
                continue

            log.warning("ext unknown msg type=%s", mtype)

    except Exception as e:
        log.info("ext disconnect session=%s reason=%s", session_id, e)
    finally:
        _sessions.pop(session_id, None)



def _update_active_tab(
    data: dict, usuario_id: int | None = None, browser_instance_id: str | None = None,
) -> None:
    global _active_tab
    payload = dict(data or {})
    browser_id = str(payload.get("browserInstanceId") or browser_instance_id or "legacy")
    window_id = payload.get("windowId")
    try:
        window_id = int(window_id) if window_id is not None else None
    except (TypeError, ValueError):
        window_id = None
    payload["browserInstanceId"] = browser_id
    payload["windowId"] = window_id
    payload["usuarioId"] = usuario_id
    key = (usuario_id, browser_id, window_id)
    previous = _active_tabs.get(key)
    if previous and previous.get("ts") == payload.get("ts") and previous.get("tabId") == payload.get("tabId"):
        return
    _active_tabs[key] = payload
    _active_tab = payload
    log.info("ext tab change tipo=%s url=%.60s", data.get("tipo"), data.get("url", ""))
    for queue in tuple(_tab_subscribers):
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            try:
                queue.get_nowait()
                queue.put_nowait(payload)
            except (asyncio.QueueEmpty, asyncio.QueueFull):
                pass


def _select_active_tab(
    usuario_id: int | None, browser_instance_id: str | None = None, window_id: int | None = None,
) -> dict:
    matches = [
        tab for (uid, browser_id, win_id), tab in _active_tabs.items()
        if (usuario_id is None or uid == usuario_id)
        and (not browser_instance_id or browser_id == browser_instance_id)
        and (window_id is None or win_id == window_id)
    ]
    if not matches:
        return {}
    return dict(max(matches, key=lambda tab: float(tab.get("ts") or 0)))


@post("/ext/capture")
async def ext_capture(data: dict) -> dict:
    chars = len(data.get("content", ""))
    log.info("ext capture tipo=%s chars=%d (usar /db/ext-capturas para persistencia)", data.get("tipo"), chars)
    return {"ok": True, "id": str(uuid.uuid4())[:8], "chars": chars}


@post("/ext/tab-change")
async def ext_tab_change(request: Request, data: dict) -> dict:
    _update_active_tab(data, getattr(request.state, "usuario_id", None), data.get("browserInstanceId"))
    return {"ok": True}


@post("/ext/cmd")
async def ext_cmd_route(request: Request, data: dict) -> dict:
    try:
        out = await ext_cmd(
            str(data.get("cmd") or ""), data.get("params") or {}, float(data.get("timeout") or 12),
            usuario_id=getattr(request.state, "usuario_id", None),
            browser_instance_id=data.get("browserInstanceId") or data.get("browser_instance_id"),
            session_id=data.get("sessionId") or data.get("session_id"),
        )
        return {"ok": True, "data": out}
    except Exception as e:
        return {"ok": False, "error": str(e)}


@get("/ext/tab")
async def ext_tab(
    request: Request, browser_instance_id: str | None = None, window_id: int | None = None,
) -> dict:
    return {"ok": True, "tab": _select_active_tab(
        getattr(request.state, "usuario_id", None), browser_instance_id, window_id,
    )}


@get("/ext/tab-stream", media_type="text/event-stream")
async def ext_tab_stream(
    request: Request, browser_instance_id: str | None = None, window_id: int | None = None,
) -> Stream:
    async def generator():
        queue: asyncio.Queue = asyncio.Queue(maxsize=64)
        _tab_subscribers.add(queue)
        try:
            current = _select_active_tab(
                getattr(request.state, "usuario_id", None), browser_instance_id, window_id,
            )
            yield f"data: {json.dumps(current)}\n\n".encode()
            while True:
                try:
                    data = await asyncio.wait_for(queue.get(), timeout=25.0)
                    if browser_instance_id and data.get("browserInstanceId") != browser_instance_id:
                        continue
                    if window_id is not None and data.get("windowId") != window_id:
                        continue
                    if getattr(request.state, "usuario_id", None) is not None and data.get("usuarioId") != getattr(request.state, "usuario_id", None):
                        continue
                    yield f"data: {json.dumps(data)}\n\n".encode()
                except asyncio.TimeoutError:
                    yield b": keepalive\n\n"
        finally:
            _tab_subscribers.discard(queue)

    return Stream(
        generator(),
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@get("/ext/status")
async def ext_status(request: Request) -> dict:
    uid = getattr(request.state, "usuario_id", None)
    if uid is not None:
        db = await get_db()
        async with db.execute("SELECT es_sistema FROM usuarios WHERE id = ?", (uid,)) as cur:
            row = await cur.fetchone()
        if row and row["es_sistema"]:
            uid = None
    sessions = [item for item in _sessions.values() if uid is None or item.usuario_id == uid]
    try:
        sess = get_active_session(usuario_id=uid)
    except RuntimeError:
        sess = max(sessions, key=lambda item: item.connected_at, default=None)
    if not sess:
        return {"connected": False, "sessions": []}
    return {
        "connected":    True,
        "extensionId":  sess.extension_id,
        "extensions":   sess.extensions,
        "sessionId":    sess.session_id,
        "browserInstanceId": sess.browser_instance_id,
        "activeTab":    _select_active_tab(uid, sess.browser_instance_id),
        "sessions": [{
            "sessionId": item.session_id,
            "extensionId": item.extension_id,
            "browserInstanceId": item.browser_instance_id,
            "extensions": item.extensions,
        } for item in sessions],
    }


EXT_ROUTES = [ext_ws, ext_capture, ext_tab_change, ext_cmd_route, ext_tab, ext_tab_stream, ext_status]

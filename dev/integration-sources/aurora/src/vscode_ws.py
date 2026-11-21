
import asyncio
import json
import logging
import re
import time
import uuid
from pathlib import Path

import httpx
from litestar import get, post, websocket
from litestar.connection import Request, WebSocket

from db.connection import get_db
from eventos_ws import listar_sesiones
from tools.view_actions import view_invoke

_LABS_ORIGIN = "http://127.0.0.1:7779"

log = logging.getLogger("aurora.vscode")

# Se lee el archivo fuente de temas en vivo en vez de mantener una copia --
# son 32 temas y cambian de vez en cuando; duplicar la tabla acá sería una
# segunda fuente de verdad que se desincroniza sola.
_THEMES_FILE = Path(__file__).resolve().parent.parent / "ui" / "components" / "themes" / "index.js"
_DEFAULT_ACCENT = "#00e5cc"
_VERDE = "#3ecf6a"


def _accent_para_tema(theme_id: str) -> str:
    try:
        texto = _THEMES_FILE.read_text(encoding="utf-8")
    except OSError:
        return _DEFAULT_ACCENT
    for linea in texto.splitlines():
        if f"id: '{theme_id}'" in linea:
            m = re.search(r"accent:\s*'(#[0-9a-fA-F]{6})'", linea)
            if m:
                return m.group(1)
    return _DEFAULT_ACCENT


async def _resolver_bold(usuario_id: int) -> dict:
    """Misma resolución que extensions/aihub/content-scripts/bold-hud.js:
    'green' fijo, 'aurora' sigue el tema (animado si el tema activo se llama
    justo 'aurora'), 'custom' el color elegido. Una sola fuente de verdad
    (la config guardada en /db/extensions/bold), no una copia aparte."""
    db = await get_db()
    async with db.execute(
        "SELECT valor FROM ajustes WHERE usuario_id=? AND clave='extension:bold:state'", (usuario_id,),
    ) as cur:
        row = await cur.fetchone()
    mode = "green"
    custom = ""
    if row and row["valor"]:
        try:
            cfg = (json.loads(row["valor"]) or {}).get("config") or {}
        except (json.JSONDecodeError, TypeError):
            cfg = {}
        if cfg.get("mode") in ("green", "aurora", "custom"):
            mode = cfg["mode"]
        if re.match(r"^#[0-9a-fA-F]{6}$", str(cfg.get("boldColor") or "")):
            custom = cfg["boldColor"]

    async with db.execute(
        "SELECT valor FROM ajustes WHERE usuario_id=? AND clave='theme'", (usuario_id,),
    ) as cur:
        row = await cur.fetchone()
    theme_id = row["valor"] if row else "aurora"

    if mode == "custom" and custom:
        return {"mode": mode, "color": custom, "animated": False}
    if mode == "aurora":
        return {"mode": mode, "color": _accent_para_tema(theme_id), "animated": theme_id == "aurora"}
    return {"mode": "green", "color": _VERDE, "animated": False}

# Igual patrón que eventos_ws.py (socket por usuario), pero bidireccional:
# acá además llegan resultados de comandos, correlacionados por id en
# _pending -- mismo estilo poll-en-memoria que runtime_approvals.py, sin
# asyncio.Future (más simple, sobrevive a que el handler cambie de loop).
_sockets: dict[int, set[WebSocket]] = {}
_pending: dict[str, dict] = {}
# asyncio sólo guarda una referencia DÉBIL a las tasks -- una que nadie más
# referencia puede ser recolectada a mitad de ejecución (silenciosamente, sin
# excepción visible). _manejar_push espera hasta 30s (pick_session), tiempo
# de sobra para que el GC la mate. Referencia fuerte acá + auto-limpieza al
# terminar, patrón recomendado por la docs de asyncio.create_task.
_tareas_push: set[asyncio.Task] = set()


@websocket("/vscode/ws")
async def vscode_ws(socket: WebSocket) -> None:
    await socket.accept()
    uid = socket.state.usuario_id
    _sockets.setdefault(uid, set()).add(socket)
    log.debug("vscode: conectado (usuario %d, %d sockets)", uid, len(_sockets[uid]))
    try:
        while True:
            msg = await socket.receive_json()
            if not isinstance(msg, dict):
                continue
            if msg.get("type") == "result":
                entry = _pending.get(str(msg.get("id") or ""))
                if entry is not None:
                    entry["status"] = "done"
                    entry["result"] = msg
            elif msg.get("type") == "push":
                # VS Code inicia acá (clic derecho > Aurora), no responde a un
                # comando -- reusa el mismo view_invoke que ya usa Pi, en vez
                # de armar un bus /eventos aparte para esto.
                tarea = asyncio.create_task(_manejar_push(uid, msg))
                _tareas_push.add(tarea)
                tarea.add_done_callback(_tareas_push.discard)
    except Exception:
        pass
    finally:
        conj = _sockets.get(uid)
        if conj:
            conj.discard(socket)
            if not conj:
                _sockets.pop(uid, None)


async def _manejar_push(usuario_id: int, msg: dict) -> None:
    if msg.get("kind") == "component_save":
        await _guardar_component_desde_vscode(msg)
        return
    prompt = str(msg.get("prompt") or "").strip()
    if not prompt:
        return

    # Antes esto se mandaba SIN target -- llegaba a TODAS las Aurora abiertas
    # y cada una disparaba su propia sesión agéntica en paralelo (mismo
    # código, N ejecuciones reales). Ahora se elige UNA sola, vía sessionId
    # (eventos_ws.py) -- directo si hay una sola conectada, o preguntándole
    # a VS Code (pick_session) si hay más de una.
    sesiones = listar_sesiones(usuario_id)
    if not sesiones:
        log.warning("vscode push: no hay ninguna Aurora conectada")
        return
    if len(sesiones) == 1:
        session_id = sesiones[0]["sessionId"]
    else:
        opciones = [
            {"sessionId": s["sessionId"], "label": s.get("label") or s.get("surface") or s["sessionId"][:8]}
            for s in sesiones
        ]
        elegido = await enviar_comando(usuario_id, "pick_session", {"options": opciones}, timeout=30.0)
        if not elegido.get("ok") or not elegido.get("sessionId"):
            log.warning("vscode push: no se eligió a qué sesión mandar")
            return
        session_id = elegido["sessionId"]

    enviar = msg.get("mode") != "compose"
    action = "send_message" if enviar else "compose"
    args = {"message": prompt} if enviar else {"text": prompt}
    resultado = await view_invoke(
        {"view": "assistant", "action": action, "args": args},
        {"usuario_id": usuario_id, "session_id": session_id},
    )
    if not resultado.get("ok"):
        log.warning("vscode push %s falló: %s", msg.get("action"), resultado.get("error"))


async def _guardar_component_desde_vscode(msg: dict) -> None:
    """VS Code guardó un .jsx/.css extraído (ver labs_vscode_abrir en
    labs_studio.py) -- se lee el componente actual para no perder el OTRO
    campo (js/css viajan juntos en el PUT) y se escribe de vuelta."""
    slug = str(msg.get("slug") or "").strip()
    campo = msg.get("file")
    contenido = msg.get("content")
    if not slug or campo not in ("js", "css") or contenido is None:
        return
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            actual = await client.get(f"{_LABS_ORIGIN}/labs/components/{slug}")
            data = actual.json() if actual.status_code == 200 else {}
            payload = {
                "js": data.get("js", ""), "css": data.get("css", ""),
                **{key: data.get(key) for key in ("componentMap", "layoutOverrides", "layoutMode", "layerOrder") if key in data},
            }
            payload[campo] = contenido
            await client.post(f"{_LABS_ORIGIN}/labs/components/{slug}", json=payload)
    except Exception:
        log.warning("no se pudo guardar component_save de VS Code: %s", slug)


def vscode_conectado(usuario_id: int) -> bool:
    return bool(_sockets.get(int(usuario_id)))


async def _notificar_bold(usuario_id: int) -> None:
    conj = _sockets.get(usuario_id)
    if not conj:
        return
    resuelto = await _resolver_bold(usuario_id)
    mensaje = {"type": "theme", **resuelto}
    for s in list(conj):
        try:
            await s.send_json(mensaje)
        except Exception:
            conj.discard(s)


notificar_tema = _notificar_bold
notificar_bold_config = _notificar_bold


async def enviar_comando(usuario_id: int, action: str, datos: dict | None = None, timeout: float = 8.0) -> dict:
    conj = _sockets.get(usuario_id)
    if not conj:
        return {"ok": False, "error": "vscode_no_conectado"}
    cmd_id = uuid.uuid4().hex[:16]
    _pending[cmd_id] = {"status": "pending", "result": None}
    mensaje = {"type": "command", "id": cmd_id, "action": action, **(datos or {})}
    muertos = []
    for s in list(conj):
        try:
            await s.send_json(mensaje)
        except Exception:
            muertos.append(s)
    for s in muertos:
        conj.discard(s)

    start = time.monotonic()
    try:
        while time.monotonic() - start < timeout:
            entry = _pending.get(cmd_id)
            if entry and entry["status"] == "done":
                return entry["result"]
            await asyncio.sleep(0.1)
        return {"ok": False, "error": "timeout"}
    finally:
        _pending.pop(cmd_id, None)


@post("/vscode/comando")
async def comando(request: Request, data: dict) -> dict:
    uid = getattr(request.state, "usuario_id", None)
    action = str(data.get("action") or "").strip()
    if not action:
        return {"ok": False, "error": "falta_action"}
    return await enviar_comando(uid, action, data.get("datos"))


@get("/vscode/accent")
async def accent(request: Request) -> dict:
    uid = getattr(request.state, "usuario_id", None)
    return {"ok": True, **await _resolver_bold(uid)}


VSCODE_WS_ROUTES = [vscode_ws, comando, accent]

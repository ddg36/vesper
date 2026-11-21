
import logging
import time
import uuid

from litestar import websocket
from litestar.connection import WebSocket

log = logging.getLogger("aurora.eventos")

# Antes era un set de WebSockets pelados -- alcanzaba para "avisale a todos",
# pero no hay forma de mandarle a UNO solo si no se sabe nada de cada
# conexión. Ahora cada conexión tiene un session_id (fresco, generado acá
# mismo al conectar -- "abrir una ventana nueva" siempre es una sesión
# nueva, no hace falta que sobreviva a un reload) + metadata que el propio
# cliente reporta (qué superficie es, qué tiene activo ahora).
_sesiones: dict[int, dict[str, dict]] = {}


@websocket("/eventos")
async def eventos_ws(socket: WebSocket) -> None:
    await socket.accept()
    uid = socket.state.usuario_id
    session_id = uuid.uuid4().hex
    entrada = {"socket": socket, "meta": {"surface": None, "label": None, "connectedAt": time.time()}}
    _sesiones.setdefault(uid, {})[session_id] = entrada
    log.debug("eventos: sesión %s conectada (usuario %d, %d sesiones)", session_id, uid, len(_sesiones[uid]))
    try:
        await socket.send_json({"tipo": "sesion_id", "datos": {"sessionId": session_id}, "ts": int(time.time())})
    except Exception:
        pass
    try:
        while True:
            msg = await socket.receive_json()
            if not isinstance(msg, dict):
                continue
            if msg.get("tipo") == "identidad":
                datos = msg.get("datos") or {}
                entrada["meta"]["surface"] = str(datos.get("surface") or "") or None
                entrada["meta"]["label"] = str(datos.get("label") or "") or None
    except Exception:
        pass
    finally:
        sesiones_usuario = _sesiones.get(uid)
        if sesiones_usuario:
            sesiones_usuario.pop(session_id, None)
            if not sesiones_usuario:
                _sesiones.pop(uid, None)


def suscriptores_activos(usuario_id: int) -> int:
    return len(_sesiones.get(int(usuario_id), {}))


def listar_sesiones(usuario_id: int) -> list[dict]:
    sesiones_usuario = _sesiones.get(int(usuario_id), {})
    return [
        {"sessionId": sid, **entrada["meta"]}
        for sid, entrada in sesiones_usuario.items()
    ]


async def emitir(usuario_id: int, tipo: str, datos: dict | None = None) -> int:
    """Difusión general -- a TODAS las sesiones del usuario. Sigue siendo lo
    correcto para avisos globales (cambio de tema, ajustes). Para dirigir a
    una sesión puntual, usar emitir_a_sesion."""
    sesiones_usuario = _sesiones.get(usuario_id)
    if not sesiones_usuario:
        return 0
    evento = {"tipo": tipo, "datos": datos or {}, "ts": int(time.time())}
    muertas = []
    entregados = 0
    for sid, entrada in list(sesiones_usuario.items()):
        try:
            await entrada["socket"].send_json(evento)
            entregados += 1
        except Exception:
            muertas.append(sid)
    for sid in muertas:
        sesiones_usuario.pop(sid, None)
    if not sesiones_usuario:
        _sesiones.pop(usuario_id, None)
    return entregados


async def emitir_a_sesion(usuario_id: int, session_id: str, tipo: str, datos: dict | None = None) -> bool:
    sesiones_usuario = _sesiones.get(usuario_id)
    entrada = sesiones_usuario.get(session_id) if sesiones_usuario else None
    if not entrada:
        return False
    evento = {"tipo": tipo, "datos": datos or {}, "ts": int(time.time())}
    try:
        await entrada["socket"].send_json(evento)
        return True
    except Exception:
        sesiones_usuario.pop(session_id, None)
        return False


EVENTOS_WS_ROUTES = [eventos_ws]

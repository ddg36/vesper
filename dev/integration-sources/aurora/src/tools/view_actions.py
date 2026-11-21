
import asyncio
import time
import uuid
from collections import deque

from litestar import get, post
from litestar.connection import Request

from eventos_ws import emitir

from .contract import ToolContract, schema
from .registry import register


_PENDIENTES: dict[str, tuple[asyncio.Future, int, bool]] = {}
_AUDIT = deque(maxlen=200)
TIMEOUT_S = 20


def _target_from_caller(caller: dict) -> dict:
    origin = caller.get("origin") if isinstance(caller.get("origin"), dict) else {}
    owner = caller.get("owner") if isinstance(caller.get("owner"), dict) else {}
    target = {
        # Vigilia conserva la identidad del browser/window dentro de caller.owner.
        # Sin leerla acá, ai_view_request se emitía sin target y cualquier UI
        # conectada del mismo usuario podía responder primero. Para acciones
        # mount=false (como UI Studio Preview) eso convierte una captura válida
        # en un falso "vista no activa" o la enruta a otra ventana.
        "browserInstanceId": (
            caller.get("browser_instance_id")
            or origin.get("browserInstanceId")
            or origin.get("browser_instance_id")
            or owner.get("browserInstanceId")
            or owner.get("browser_instance_id")
        ),
        "surfaceInstanceId": (
            caller.get("surface_instance_id")
            or origin.get("surfaceInstanceId")
            or origin.get("surface_instance_id")
        ),
        "windowId": (
            caller.get("window_id")
            if caller.get("window_id") is not None
            else origin.get("windowId")
            if origin.get("windowId") is not None
            else owner.get("windowId")
        ),
        "surface": caller.get("surface") or origin.get("surface"),
        # sessionId (eventos_ws.py) es la vía nueva y universal -- no depende
        # de la extensión de Chrome como browserInstanceId/surfaceInstanceId,
        # así que también sirve para apuntar a una Aurora corriendo dentro de
        # VS Code (webview sin extensión).
        "sessionId": caller.get("session_id"),
    }
    return {key: value for key, value in target.items() if value is not None and value != ""}


async def _roundtrip(op: str, args: dict, caller: dict) -> dict:
    uid = caller.get("usuario_id")
    if uid is None:
        return {"ok": False, "error": "Sin usuario en contexto."}
    view = str(args.get("view") or "").strip()
    if op == "invoke" and not view:
        return {"ok": False, "error": "view es requerido."}
    action = str(args.get("action") or "").strip()
    if op in {"invoke", "duo_invoke"} and not action:
        return {"ok": False, "error": "action es requerido."}
    action_args = args["args"] if "args" in args else {}
    if not isinstance(action_args, dict):
        return {"ok": False, "error": "args debe ser un objeto JSON."}

    req_id = uuid.uuid4().hex
    fut = asyncio.get_running_loop().create_future()
    _PENDIENTES[req_id] = (fut, uid, bool(args.get("mount", True)))
    started = time.monotonic()
    try:
        entregados = await emitir(uid, "ai_view_request", {
            "reqId": req_id, "op": op, "view": view or None,
            "action": action or None, "args": action_args,
            "mount": bool(args.get("mount", True)),
            # ui-studio vive en el shell de Labs, que es su propia window/surface.
            # Heredar el target del caller hace que esa UI descarte el request
            # (matchesSemanticTarget falla por windowId) y el roundtrip muera
            # por timeout. Con no_target=true, el evento va sin filtro y solo
            # responde la superficie que realmente tiene la vista activa.
            "target": {} if args.get("no_target") else _target_from_caller(caller),
        })
        if not entregados:
            return {
                "ok": False,
                "error": "Aurora UI no está conectada para responder la acción semántica.",
                "reason": "ui_disconnected",
            }
        try:
            result = await asyncio.wait_for(fut, TIMEOUT_S)
        except asyncio.TimeoutError:
            result = {"ok": False, "error": "Aurora UI no respondió a la acción semántica.", "reason": "timeout"}
        _AUDIT.appendleft({
            "request_id": req_id, "usuario_id": uid, "operation": op,
            "view": view or None, "action": action or None,
            "ok": bool(result.get("ok")), "error": result.get("error"),
            "duration_ms": round((time.monotonic() - started) * 1000),
            "ts": int(time.time()),
        })
        return result
    finally:
        _PENDIENTES.pop(req_id, None)


async def view_describe(args: dict, caller: dict) -> dict:
    return await _roundtrip("describe", args, caller)


async def view_invoke(args: dict, caller: dict) -> dict:
    return await _roundtrip("invoke", args, caller)


async def duo_companion_describe(args: dict, caller: dict) -> dict:
    return await _roundtrip("duo_describe", args, caller)


async def duo_companion_invoke(args: dict, caller: dict) -> dict:
    return await _roundtrip("duo_invoke", args, caller)


def _record_view_action_answer(uid: int | None, data: dict) -> dict:
    req_id = str(data.get("reqId") or "")
    pending = _PENDIENTES.get(req_id)
    if not pending or pending[1] != uid:
        return {"ok": False, "error": "reqId desconocido, vencido o de otro usuario."}
    fut = pending[0]
    if fut.done():
        return {"ok": False, "error": "reqId ya resuelto."}
    result = data.get("result")
    if not isinstance(result, dict):
        result = {"ok": False, "error": "Resultado UI inválido."}

    # Una invocación mount=false se emite a varias superficies Aurora. Las que
    # no tengan esa vista montada no son una respuesta definitiva: otra
    # superficie del mismo browser/window puede tenerla activa y responder
    # inmediatamente después. Ignorar este negativo evita que la primera UI
    # irrelevante gane la carrera semántica.
    mount = pending[2] if len(pending) > 2 else True
    # Compatibilidad con superficies que aún ejecutan un bundle anterior al
    # reason estructurado: varias pestañas Labs pueden seguir conectadas
    # durante un hot reload y contestar sólo con el mensaje legado.
    legacy_unmounted = str(result.get("error") or "").strip() in {
        "UI Studio no está montado.",
        "UI Studio no es el Lab activo.",
    }
    if mount is False and (result.get("reason") == "view_not_mounted" or legacy_unmounted):
        return {"ok": True, "ignored": True}

    fut.set_result(result)
    return {"ok": True}


@post("/tools/view/action/answer")
async def view_action_answer(request: Request, data: dict) -> dict:
    return _record_view_action_answer(getattr(request.state, "usuario_id", None), data)


@get("/tools/view/actions/audit")
async def view_actions_audit(request: Request) -> dict:
    uid = getattr(request.state, "usuario_id", None)
    return {"ok": True, "events": [event for event in _AUDIT if event["usuario_id"] == uid]}


VIEW_ACTION_ROUTES = [view_action_answer, view_actions_audit]


register(ToolContract(
    name="view_describe",
    description="Discovers Aurora's views and semantic actions. With view set, mounts it and returns its current contract.",
    input_schema=schema({"view": {"type": "string", "description": "Vista opcional: canvas, scratchpad o md-reader."}}),
    handler=view_describe, risk="low", tags=["aihub", "view", "discovery"], timeout=TIMEOUT_S + 5,
))

register(ToolContract(
    name="view_invoke",
    description="Triggers a semantic action on an Aurora view without hunting for DOM buttons. Call view_describe first.",
    input_schema=schema({
        "view": {"type": "string"}, "action": {"type": "string"},
        "args": {"type": "object"},
        "mount": {"type": "boolean", "default": True, "description": "false = sólo invoca si la vista ya está montada; nunca navega para montarla."},
        "no_target": {"type": "boolean", "default": False, "description": "true = no filtres por window/surface del caller (para vistas que viven en su propia superficie, como ui-studio en el shell de Labs)."},
    }, ["view", "action"]),
    handler=view_invoke, risk="medium", tags=["aihub", "view", "action"], timeout=TIMEOUT_S + 5,
))

register(ToolContract(
    name="duo_companion_describe",
    description="Reports only AIChat's current Duo companion module. Doesn't navigate or let you pick another view.",
    input_schema=schema({}),
    handler=duo_companion_describe, risk="low", tags=["aihub", "duo", "view"], timeout=TIMEOUT_S + 5,
))

register(ToolContract(
    name="duo_companion_invoke",
    description="Triggers an action on AIChat's current Duo companion module. Call duo_companion_describe first to see its actions.",
    input_schema=schema({
        "action": {"type": "string"},
        "args": {"type": "object"},
    }, ["action"]),
    handler=duo_companion_invoke, risk="medium", tags=["aihub", "duo", "view", "action"], timeout=TIMEOUT_S + 5,
))

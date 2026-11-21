import asyncio
import uuid

from litestar import post
from litestar.connection import Request

from eventos_ws import emitir

from .contract import ToolContract, schema
from .registry import register


TIMEOUT_S = 930
_PENDIENTES: dict[str, tuple[asyncio.Future, int]] = {}


def _describir_sesion(s: dict) -> str:
    partes = [str(s.get("id") or "?"), str(s.get("provider") or "?")]
    if s.get("label"):
        partes.append(str(s["label"]))
    if s.get("availability") and s["availability"] != "available":
        partes.append(f"[{s['availability']}]")
    return " · ".join(partes)


def _con_texto(resultado: dict, operation: str) -> dict:
    """El formateador de feedback lee output/error/text, y esta tool devolvía la
    respuesta del modelo en 'respuesta' y las sesiones en 'sessions'. Sin esto,
    el round-trip funcionaba entero y la respuesta se descartaba en el último
    paso: el llamador veía '(no output)'."""
    if not isinstance(resultado, dict) or resultado.get("text"):
        return resultado
    if resultado.get("ok") is False:
        return resultado

    if operation == "ask":
        respuesta = str(resultado.get("respuesta") or "").strip()
        if respuesta:
            sesion = resultado.get("session") or {}
            cabecera = f"[{sesion.get('provider') or 'cloud'} · {sesion.get('id') or 's/id'}]"
            resultado["text"] = f"{cabecera}\n{respuesta}"
        else:
            # Sin respuesta pero ok: hay que decir por qué, no devolver vacío.
            intentos = resultado.get("attempts") or []
            resultado["text"] = ("La sesión no devolvió texto."
                                 + (f"\nIntentos: {intentos}" if intentos else ""))
        return resultado

    if operation == "list":
        sesiones = resultado.get("sessions") or []
        cap = resultado.get("capacity") or {}
        if not sesiones:
            resultado["text"] = ("No hay sesiones Cloud abiertas. Creá una con "
                                 "operation='create' y provider.")
        else:
            resultado["text"] = (
                f"{len(sesiones)} sesión(es) Cloud"
                + (f" (usadas {cap.get('used')} de {cap.get('maximum')})" if cap else "")
                + ":\n" + "\n".join(f"- {_describir_sesion(s)}" for s in sesiones))
        return resultado

    if operation == "create":
        sesion = resultado.get("session") or {}
        reusada = " (reutilizada, ya existía)" if resultado.get("reused") else ""
        resultado["text"] = f"Sesión lista{reusada}: {_describir_sesion(sesion)}"
    return resultado


async def aurora_session(args: dict, caller: dict) -> dict:
    """Round-trip controlado hacia el Session Deck que vive en Aurora UI."""
    uid = caller.get("usuario_id")
    if uid is None:
        return {"ok": False, "error": "Sin usuario en contexto."}

    operation = str(args.get("operation") or "list").strip().lower()
    if operation not in {"list", "create", "ask"}:
        return {"ok": False, "error": "operation debe ser list, create o ask."}
    task = args.get("task") if isinstance(args.get("task"), dict) else None
    prompt = str(args.get("prompt") or "").strip()
    if not prompt and task:
        objective = str(task.get("objective") or "").strip()
        if objective:
            prompt = (
                f"TASK CAPSULE (one-shot)\nObjective: {objective}\n"
                f"Context: {str(task.get('context') or '').strip()}\n"
                f"Deliverable: {str(task.get('deliverable') or '').strip()}\n"
                f"Constraints: {task.get('constraints') or []}\n"
                f"Acceptance criteria: {task.get('acceptance') or []}\n"
                "Return the complete deliverable in this response. State blockers explicitly; do not assume another turn."
            )
    if operation == "ask" and not prompt:
        return {"ok": False, "error": "ask requiere un prompt one-shot completo."}

    allowed_providers = {"gemini", "chatgpt", "claude", "deepseek", "qwen", "grok", "perplexity"}
    fallback_providers = []
    requested_fallbacks = args.get("fallback_providers")
    if not isinstance(requested_fallbacks, list):
        requested_fallbacks = []
    for item in requested_fallbacks:
        candidate = str(item or "").strip().lower()
        if candidate in allowed_providers and candidate not in fallback_providers:
            fallback_providers.append(candidate)
    default_attempts = min(3, 1 + len(fallback_providers))
    try:
        max_attempts = max(1, min(3, int(args.get("max_attempts") or default_attempts)))
    except (TypeError, ValueError):
        max_attempts = 1
    try:
        attempt_timeout_seconds = max(60, min(300, int(args.get("attempt_timeout_seconds") or 180)))
    except (TypeError, ValueError):
        attempt_timeout_seconds = 180

    req_id = uuid.uuid4().hex
    fut = asyncio.get_running_loop().create_future()
    _PENDIENTES[req_id] = (fut, uid)
    try:
        entregados = await emitir(uid, "aurora_session", {
            "reqId": req_id,
            "operation": operation,
            "provider": args.get("provider"),
            "sessionId": args.get("session_id"),
            "prompt": prompt or None,
            "task": task,
            "fallbackProviders": fallback_providers,
            "maxAttempts": max_attempts,
            "attemptTimeoutSeconds": attempt_timeout_seconds,
            "activate": bool(args.get("activate", False)),
        })
        if not entregados:
            return {
                "ok": False,
                "reason": "ui_disconnected",
                "error": "Aurora UI no está conectada; el Session Deck no puede atender la solicitud.",
            }
        try:
            return _con_texto(await asyncio.wait_for(fut, TIMEOUT_S), operation)
        except asyncio.TimeoutError:
            return {
                "ok": False,
                "reason": "timeout",
                "error": "La sesión Cloud no terminó dentro del límite. Conservá el session_id para retomarla sin repetir trabajo.",
            }
    finally:
        _PENDIENTES.pop(req_id, None)


@post("/tools/aurora-session/answer")
async def aurora_session_answer(request: Request, data: dict) -> dict:
    req_id = str(data.get("reqId") or "")
    pending = _PENDIENTES.get(req_id)
    uid = getattr(request.state, "usuario_id", None)
    if not pending or pending[1] != uid:
        return {"ok": False, "error": "reqId desconocido, vencido o de otro usuario."}
    fut = pending[0]
    if fut.done():
        return {"ok": False, "error": "reqId ya resuelto."}
    result = data.get("result")
    fut.set_result(result if isinstance(result, dict) else {"ok": False, "error": "Resultado UI inválido."})
    return {"ok": True}


AURORA_SESSION_ROUTES = [aurora_session_answer]


register(ToolContract(
    name="aurora_session",
    description=(
        "Controls ONE scarce Aurora Session Deck slot. Free providers have quotas/cooldowns/unpredictable "
        "limits — use deliberately, not for exploratory chat. For ask, send a self-contained one-shot "
        "brief: goal, minimal context, deliverable, constraints, acceptance criteria. Reuse session_id "
        "when continuity helps; list before create; don't open redundant sessions of the same provider; "
        "don't promise a spent session will continue. fallback_providers only for verified technical "
        "failures, never just for subjectively better quality."
    ),
    input_schema=schema({
        "operation": {
            "type": "string", "enum": ["list", "create", "ask"],
            "description": "list inventaría; create reserva una sesión; ask realiza una delegación one-shot.",
        },
        "provider": {
            "type": "string",
            "enum": ["gemini", "chatgpt", "claude", "deepseek", "qwen", "grok", "perplexity"],
            "description": "Proveedor deseado. Omítelo para reutilizar una sesión disponible.",
        },
        "session_id": {"type": "string", "description": "Sesión existente que debe conservar continuidad."},
        "fallback_providers": {
            "type": "array",
            "items": {
                "type": "string",
                "enum": ["gemini", "chatgpt", "claude", "deepseek", "qwen", "grok", "perplexity"],
            },
            "maxItems": 3,
            "description": "Alternativas explícitas, en orden. Sólo se usan ante un fallo técnico verificable.",
        },
        "max_attempts": {
            "type": "integer", "minimum": 1, "maximum": 3,
            "description": "Tope total de proveedores consumidos. Sin alternativas vale 1; nunca excede 3.",
        },
        "attempt_timeout_seconds": {
            "type": "integer", "minimum": 60, "maximum": 300,
            "description": "Tiempo máximo por proveedor antes de cancelarlo limpiamente. Por defecto 180 segundos.",
        },
        "prompt": {"type": "string", "description": "Brief one-shot completo; usa prompt o task para ask."},
        "task": {
            "type": "object",
            "properties": {
                "objective": {"type": "string"},
                "context": {"type": "string"},
                "deliverable": {"type": "string"},
                "constraints": {"type": "array", "items": {"type": "string"}},
                "acceptance": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["objective", "deliverable"],
            "additionalProperties": False,
            "description": "Cápsula durable reutilizable para failover sin reinterpretar la tarea.",
        },
        "activate": {
            "type": "boolean",
            "description": "Si true, lleva la cámara a esa sesión. Por defecto trabaja en segundo plano.",
        },
    }, ["operation"]),
    handler=aurora_session,
    risk="medium",
    tags=["cloud", "llm", "session", "orchestration", "scarce"],
    timeout=TIMEOUT_S + 10,
))

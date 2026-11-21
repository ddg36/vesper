import json
import hashlib
import logging
import os
import pathlib
import platform
import secrets
import time
from urllib.parse import urlsplit

from litestar import get, post, delete, Response
from litestar.connection import Request

from . import approvals, task_clock
from .config import external_servers
from .external import call_external, list_external_servers
from .prompts import list_prompts
from .protocol import handle_rpc, PROTOCOL_VERSION, cancel_client, stamp_tool_reply
from .scheduler import scheduler
from .resources import list_resources

log = logging.getLogger(__name__)
_IS_WIN = platform.system() == 'Windows'
_ROOT = pathlib.Path(__file__).resolve().parents[2]
_SESSION_FILE = _ROOT / '.aurora-state' / 'cache' / 'mcp_sessions.json'
_SESSION_TTL = 8 * 60 * 60
_SESSION_LIMIT = 1024
_SESSION_CHECKPOINT_SECONDS = 60
_NEXT_SESSION_CHECKPOINT = 0.0
_SESSION_PRUNE_SECONDS = 30
_NEXT_SESSION_PRUNE = 0.0


def _load_sessions() -> dict[str, tuple[int | None, float]]:
    try:
        if _SESSION_FILE.is_file():
            raw = json.loads(_SESSION_FILE.read_text(encoding='utf-8'))
            now_mono = time.monotonic()
            now_real = time.time()
            sessions = {}
            for sid, val in raw.items():
                if isinstance(val, list) and len(val) >= 2:
                    user, last_seen_real = val[0], float(val[1])
                    age = now_real - last_seen_real
                    if 0 <= age < _SESSION_TTL:
                        sessions[str(sid)] = (user, now_mono - age)
            return sessions
    except Exception:
        pass
    return {}


# Sesiones separadas incluso cuando varios agentes usan el mismo token humano.
# Se precargan del estado persistente para no invalidar sesiones activas tras un reinicio de Aurora.
_SESSIONS: dict[str, tuple[int | None, float]] = _load_sessions()


def _save_sessions():
    global _NEXT_SESSION_CHECKPOINT
    try:
        _SESSION_FILE.parent.mkdir(parents=True, exist_ok=True)
        now_mono = time.monotonic()
        now_real = time.time()
        data = {}
        for sid, (user, seen_mono) in list(_SESSIONS.items()):
            age = now_mono - seen_mono
            data[sid] = [user, now_real - age]
        # Escritura atomica: un crash no debe truncar sesiones existentes.
        tmp = _SESSION_FILE.with_suffix('.json.tmp')
        tmp.write_text(json.dumps(data), encoding='utf-8')
        os.replace(tmp, _SESSION_FILE)
        _NEXT_SESSION_CHECKPOINT = now_mono + _SESSION_CHECKPOINT_SECONDS
    except OSError as exc:
        log.warning('No se pudieron persistir sesiones MCP: %s', exc)


def _checkpoint_sessions():
    # Persist current last-seen timestamps at most once per minute, even if
    # the only active MCP client never starts or closes another session.
    if _SESSIONS and time.monotonic() >= _NEXT_SESSION_CHECKPOINT:
        _save_sessions()


def _prune_sessions(*, force=False):
    global _NEXT_SESSION_PRUNE
    now = time.monotonic()
    # A session lookup checks its own expiry separately; a full sweep is only
    # needed periodically or when admission reaches the session limit.
    if not force and now < _NEXT_SESSION_PRUNE:
        return
    _NEXT_SESSION_PRUNE = now + _SESSION_PRUNE_SECONDS
    cutoff = now - _SESSION_TTL
    changed = False
    for key, (_, seen) in list(_SESSIONS.items()):
        if seen < cutoff:
            _SESSIONS.pop(key, None)
            cancel_client(key)
            task_clock.discard_session(key)
            changed = True
    if changed:
        _save_sessions()


def _agent_identity(request: Request, payload: dict) -> str | None:
    """Identidad estable de la IA que inició la llamada, NUNCA de la URL/tab.

    La autenticación sigue siendo la sesión MCP. Este valor solo separa
    ownership/colas y cancelaciones entre agentes que comparten una conexión.
    Cada agente debe enviar un identificador distinto por instancia.
    """
    value = request.headers.get("x-aurora-agent-id")
    if not value:
        params = payload.get("params") or {}
        metadata = params.get("_meta") if isinstance(params, dict) else None
        if isinstance(metadata, dict):
            value = metadata.get("aurora/agentId")
    if not isinstance(value, str) or not 1 <= len(value) <= 128 or not value.isprintable():
        return None
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:32]


def _call_identity(request: Request, payload: dict, session_id: str
                   ) -> tuple[str, str | None, str]:
    """(propietario, identidad de consulta, grupo de cuota).

    Sin agentId no podemos adivinar qué IA habita una pestaña. Cada POST
    obtiene entonces un scope de consulta irrepetible, pero conserva al
    propietario de la sesión para recursos persistentes y permisos.
    """
    ai = _agent_identity(request, payload)
    if ai:
        scoped = session_id + ":ai:" + ai
        # La identidad de IA separa recursos/cancelaciones, pero la cuota
        # permanece por sesión autenticada: el caller no puede evadir límites
        # inventando infinitos x-aurora-agent-id.
        return scoped, None, session_id
    if payload.get("method") == "tools/call":
        return session_id, secrets.token_urlsafe(18), session_id
    return session_id, None, session_id


def _same_origin(request: Request) -> bool:
    origin = request.headers.get('origin')
    if not origin:
        return True
    try:
        supplied = urlsplit(origin)
        target = urlsplit(str(request.url))
        return ((supplied.scheme in ('http', 'https')
                 and supplied.hostname == target.hostname
                 and supplied.port == target.port)
                or supplied.scheme == 'chrome-extension')
    except (ValueError, TypeError):
        return False


@get("/mcp/status")
async def mcp_status() -> dict:
    return {
        "ok": True,
        "server": {"enabled": True, "transport": "streamable-http", "endpoint": "/mcp", "protocolVersion": PROTOCOL_VERSION},
        "external": list_external_servers(),
        "resources": list_resources(),
        "prompts": list_prompts(),
        "scheduler": scheduler.stats(),
        "sessions": len(_SESSIONS),
    }


@get("/mcp/client-config")
async def mcp_client_config() -> dict:
    if _IS_WIN:
        py_cmd = str(_ROOT / '.venv-windows' / 'Scripts' / 'python.exe')
    else:
        py_cmd = str(_ROOT / '.venv-linux' / 'bin' / 'python3')
    script = str(_ROOT / 'scripts' / 'aurora_mcp_stdio.py')
    return {
        "ok": True,
        "claude_desktop": {
            "mcpServers": {
                "aurora": {
                    "command": py_cmd,
                    "args": [script],
                }
            }
        },
        "streamable_http": {"url": "http://127.0.0.1:7779/mcp"},
    }


@post("/mcp")
async def mcp_streamable(request: Request, data: dict | list) -> Response:
    """Streamable HTTP MCP 2025-11-25: una petición por POST, sesiones aisladas.

    GET SSE no es obligatorio. Cuando se reciben notificaciones, responder 202
    sin JSON-RPC (no inventar id=null). Las sesiones impiden mezclar agentes.
    """
    if not _same_origin(request):
        return Response(content="Origin not allowed", status_code=403)
    supplied_version = request.headers.get('mcp-protocol-version')
    if supplied_version is not None and supplied_version != PROTOCOL_VERSION:
        return Response(content='Unsupported MCP-Protocol-Version', status_code=400)
    accepts = request.headers.get('accept', '*/*').lower()
    # Tolerar ausencia para clientes legacy, pero rechazar un Accept explicito
    # incompatible: Streamable HTTP usa JSON y opcionalmente SSE.
    if accepts not in ('*/*', '') and not (
            'application/json' in accepts and 'text/event-stream' in accepts):
        return Response(content='Expected Accept: application/json, text/event-stream',
                        status_code=406)
    if not isinstance(data, dict):
        return Response(content={"jsonrpc": "2.0", "id": None,
                "error": {"code": -32600, "message": "MCP batching is not supported"}},
                media_type="application/json", status_code=400)
    user = getattr(request.state, "usuario_id", None)
    initializing = data.get("method") == "initialize"
    _prune_sessions(force=initializing and len(_SESSIONS) >= _SESSION_LIMIT)
    headers = {"MCP-Protocol-Version": PROTOCOL_VERSION}
    if initializing:
        if len(_SESSIONS) >= _SESSION_LIMIT:
            return Response(content="Too many MCP sessions", status_code=429)
        session_id = secrets.token_urlsafe(24)
        result = await handle_rpc(data, user, client_id=session_id, strict=True)
        if result is not None and "result" in result:
            _SESSIONS[session_id] = (user, time.monotonic())
            _save_sessions()
            headers["Mcp-Session-Id"] = session_id
    else:
        session_id = request.headers.get("mcp-session-id", "")
        record = _SESSIONS.get(session_id)
        if (not record or record[0] != user
                or record[1] <= time.monotonic() - _SESSION_TTL):
            return Response(content="Unknown or expired MCP session", status_code=404)
        _SESSIONS[session_id] = (user, time.monotonic())
        _checkpoint_sessions()
        client_id, scope, group = _call_identity(request, data, session_id)
        result = await handle_rpc(data, user, client_id=client_id, strict=True,
                                  quota_group=group, request_scope=scope)
    if result is None:
        return Response(content="", status_code=202, headers=headers)
    return Response(content=stamp_tool_reply(data, result), media_type="application/json",
                    status_code=200, headers=headers)


@delete("/mcp", status_code=200)
async def mcp_terminate(request: Request) -> Response:
    user = getattr(request.state, "usuario_id", None)
    session_id = request.headers.get("mcp-session-id", "")
    record = _SESSIONS.get(session_id)
    if not record or record[0] != user:
        return Response(content="Unknown MCP session", status_code=404)
    _SESSIONS.pop(session_id, None)
    _save_sessions()
    # Incluye las esperas de aprobación que aún no entraron al planificador.
    cancel_client(session_id)
    task_clock.discard_session(session_id)
    return Response(content="", status_code=204)


@post("/mcp/rpc")
async def mcp_rpc(request: Request, data: dict | list) -> Response:
    """Compatibilidad explícita y segura para clientes MCP JSON-RPC directos.

    Procesa solicitudes JSON-RPC 2.0 individuales sobre el planificador central,
    usando la misma autenticación, autorizaciones, cuotas y aislamiento por agente.
    """
    if not _same_origin(request):
        return Response(content="Origin not allowed", status_code=403)
    if not isinstance(data, dict):
        return Response(
            content={"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "MCP batching is not supported"}},
            media_type="application/json",
            status_code=400,
        )
    user = getattr(request.state, "usuario_id", None)
    # Los clientes legacy sin sesión NO pueden compartir el mismo espacio de
    # requestId: varias IA detrás de 127.0.0.1 suelen enviar id=1 a la vez.
    # Su cuota sigue agrupada por usuario+IP, aunque cada request está aislada.
    client_ip = request.client.host if request.client else 'local'
    quota_group = f'rpc:{user}:{client_ip}'
    session_id = request.headers.get('mcp-session-id', '')
    if session_id:
        _prune_sessions()
        record = _SESSIONS.get(session_id)
        if (not record or record[0] != user
                or record[1] <= time.monotonic() - _SESSION_TTL):
            return Response(content='Unknown MCP session', status_code=404)
        _SESSIONS[session_id] = (user, time.monotonic())
        _checkpoint_sessions()
        client_id, request_scope, quota_group = _call_identity(request, data, session_id)
    else:
        client_id = 'rpc-one-shot:' + secrets.token_urlsafe(16)
        request_scope = None
        # Cancelar por requestId solo se admite con una sesión identificada.
        if data.get('method') == 'notifications/cancelled':
            return Response(content='', status_code=202)
    try:
        result = await handle_rpc(data, user, client_id=client_id, strict=False,
                                  quota_group=quota_group, request_scope=request_scope)
    finally:
        # A sessionless RPC identity exists for one request only. Keeping its
        # task clock would eventually exhaust the shared 2048-task limit.
        if not session_id:
            task_clock.discard_session(client_id)
    headers = {"MCP-Protocol-Version": PROTOCOL_VERSION}
    if result is None:
        return Response(content="", status_code=202, headers=headers)
    return Response(content=stamp_tool_reply(data, result), media_type="application/json", status_code=200, headers=headers)


@get("/mcp/external")
async def mcp_external_list() -> dict:
    return {"ok": True, "servers": list_external_servers()}


@post("/mcp/external/{server_id:str}/rpc")
async def mcp_external_rpc(server_id: str, data: dict) -> dict:
    return await call_external(server_id, data.get("method", "tools/list"), data.get("params") or {})


@get("/mcp/approvals")
async def mcp_approvals_list(request: Request) -> dict:
    usuario_id = getattr(request.state, "usuario_id", None)
    return {"ok": True, "pending": await approvals.list_pending(usuario_id)}


@post("/mcp/approvals/{approval_id:str}/decide")
async def mcp_approvals_decide(approval_id: str, data: dict, request: Request) -> dict:
    decision = data.get("decision")
    if decision not in ("allow", "deny"):
        return {"ok": False, "error": "decision debe ser allow o deny"}
    usuario_id = getattr(request.state, "usuario_id", None)
    ok = await approvals.decide(approval_id, decision, usuario_id)
    if not ok:
        return {"ok": False, "error": "Aprobación no encontrada o ya vencida"}
    return {"ok": True}


MCP_ROUTES = [
    mcp_status, mcp_client_config, mcp_streamable, mcp_terminate,
    mcp_rpc,
    mcp_external_list, mcp_external_rpc,
    mcp_approvals_list, mcp_approvals_decide,
]

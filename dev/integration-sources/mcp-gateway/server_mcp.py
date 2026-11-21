import contextlib
import contextvars
import json
import logging
import os
import hmac
import hashlib
import ipaddress
import pathlib
import sys
import threading
import time
import urllib.request
from collections import Counter, OrderedDict
from dataclasses import dataclass
from urllib.parse import parse_qs
import anyio
import uvicorn
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Route
from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.sse import SseServerTransport
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings

# Windows' embeddable Python can use a ._pth file that omits the script
# directory. Keep the sidecar's own modules importable in that runtime.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from gateway_profiles import PROFILES, get_profile
from gateway_rest import make_rest_endpoints
from gateway_pairing import PairingStore, pairing_routes

log = logging.getLogger("aurora_mcp_gateway")

AURORA_MCP_URL = os.environ.get("AURORA_MCP_URL", "http://127.0.0.1:7779/mcp")
AURORA_TOKEN_PATH = pathlib.Path(os.environ.get(
    "AURORA_MCP_TOKEN_FILE",
    str(pathlib.Path(__file__).resolve().parents[1] / "aurora" / ".aurora-state" / "config" / "service-token.txt"),
))

@dataclass(frozen=True)
class Catalog:
    tools: list[types.Tool]
    aliases: dict[str, str]
    schemas: dict[str, dict]
    resources: list[types.Resource]
    prompts: list[types.Prompt]


_CATALOG_LIMIT = 128
_CATALOG_TTL = 30.0
_CATALOG_LOCK = threading.Lock()
# Values contain no credentials; each snapshot belongs only to its token hash.
_CATALOGS: OrderedDict[bytes, tuple[float, Catalog, int]] = OrderedDict()
_CATALOG_SEQUENCE = 0
_BOUND_AURORA_TOKEN: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "bound_aurora_token", default=None
)
_AURORA_SESSION_LIMIT = 128
_AURORA_SESSION_LOCK = threading.Lock()
# Credentials themselves are never used as cache keys or logged.
_AURORA_SESSIONS: OrderedDict[bytes, str] = OrderedDict()


class _SessionFlight:
    def __init__(self):
        self.done = threading.Event()
        self.session_id: str | None = None


_AURORA_SESSION_FLIGHTS: dict[bytes, _SessionFlight] = {}


def _session_key(token: str, expected_user_id: int | None = None) -> bytes:
    if expected_user_id is None:
        return hashlib.sha256(token.encode("utf-8")).digest()
    _upstream_headers(token, expected_user_id)
    return hashlib.sha256(b"aurora-user-session\0" + token.encode("utf-8") +
                          b"\0" + str(expected_user_id).encode("ascii")).digest()


def _upstream_headers(token: str, expected_user_id: int | None = None) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    if expected_user_id is not None:
        if type(expected_user_id) is not int or expected_user_id <= 0:
            raise ValueError("Invalid expected Aurora user")
        headers["X-Aurora-Expected-User-Id"] = str(expected_user_id)
    return headers


def _discard_session(token: str, session_id: str | None, expected_user_id: int | None = None) -> None:
    """A stale 404 must not invalidate a newer session from another request."""
    if session_id is None:
        return
    key = _session_key(token, expected_user_id)
    with _AURORA_SESSION_LOCK:
        if _AURORA_SESSIONS.get(key) == session_id:
            del _AURORA_SESSIONS[key]


def _get_aurora_token() -> str:
    """Usa el token del usuario activo en el Side Panel de Aurora (para sincronizar permisos/eventos),
    con fallback a service-token.txt."""
    explicit_token = os.environ.get("AURORA_MCP_TOKEN", "").strip()
    if explicit_token:
        return explicit_token
    try:
        req = urllib.request.Request(AURORA_MCP_URL.removesuffix("/mcp") + "/db/usuarios/activo")
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if data.get("token"):
                return str(data["token"]).strip()
    except Exception:
        pass
    try:
        return AURORA_TOKEN_PATH.read_text(encoding="utf-8").strip()
    except Exception:
        pass
    return ""


def _ensure_session_sync(token: str, expected_user_id: int | None = None) -> str | None:
    headers = _upstream_headers(token, expected_user_id)
    key = _session_key(token, expected_user_id)
    with _AURORA_SESSION_LOCK:
        cached = _AURORA_SESSIONS.get(key)
        if cached is not None:
            _AURORA_SESSIONS.move_to_end(key)
            return cached
        flight = _AURORA_SESSION_FLIGHTS.get(key)
        owner = flight is None
        if owner:
            flight = _SessionFlight()
            _AURORA_SESSION_FLIGHTS[key] = flight
    if not owner:
        # The owner has bounded network operations; do not let a stalled peer
        # hold unrelated identities or worker threads indefinitely.
        flight.done.wait(timeout=16.0)
        return flight.session_id

    init_payload = json.dumps({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": {"name": "aurora-gateway", "version": "1.0"},
        },
    }).encode("utf-8")
    sid = None
    try:
        req = urllib.request.Request(
            AURORA_MCP_URL,
            data=init_payload,
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10.0) as resp:
            sid = resp.headers.get("mcp-session-id")
            if sid:
                # Confirmación initialized
                try:
                    init_notif = json.dumps({
                        "jsonrpc": "2.0",
                        "method": "notifications/initialized",
                    }).encode("utf-8")
                    notif_req = urllib.request.Request(
                        AURORA_MCP_URL,
                        data=init_notif,
                        headers={**headers, "Mcp-Session-Id": sid},
                        method="POST",
                    )
                    urllib.request.urlopen(notif_req, timeout=5.0).close()
                except Exception:
                    pass
    except Exception:
        # An upstream exception may contain sensitive request or URL data.
        log.warning("Could not initialize the Aurora MCP session")
    finally:
        with _AURORA_SESSION_LOCK:
            if sid:
                _AURORA_SESSIONS[key] = sid
                _AURORA_SESSIONS.move_to_end(key)
                while len(_AURORA_SESSIONS) > _AURORA_SESSION_LIMIT:
                    _AURORA_SESSIONS.popitem(last=False)
            flight.session_id = sid
            _AURORA_SESSION_FLIGHTS.pop(key, None)
            flight.done.set()
    return sid


def _aurora_rpc_sync(method: str, params: dict | None = None, timeout: float = 120.0, *, token: str | None = None, expected_user_id: int | None = None) -> dict:
    # This header is only a restriction when the upstream implements it. Do
    # not enable paired credentials until upstream enforcement is established.
    if token is None:
        token = _get_aurora_token()
    headers = _upstream_headers(token, expected_user_id)
    session_id = _ensure_session_sync(token, expected_user_id)

    payload = json.dumps(
        {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
    ).encode("utf-8")

    if session_id:
        headers["Mcp-Session-Id"] = session_id

    req = urllib.request.Request(AURORA_MCP_URL, data=payload, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        if err.code == 404:
            # Sesión caducada o reinicio de Aurora: regenerar sesión y reintentar
            _discard_session(token, session_id, expected_user_id)
            new_sid = _ensure_session_sync(token, expected_user_id)
            retry_headers = _upstream_headers(token, expected_user_id)
            if new_sid:
                retry_headers["Mcp-Session-Id"] = new_sid
            retry_req = urllib.request.Request(
                AURORA_MCP_URL, data=payload, headers=retry_headers, method="POST"
            )
            try:
                with urllib.request.urlopen(retry_req, timeout=timeout) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as retry_error:
                if retry_error.code != 404:
                    # A server error may follow an already executed write.
                    # Only an absent endpoint is eligible for legacy fallback.
                    raise
                _discard_session(token, new_sid, expected_user_id)
                if expected_user_id is not None:
                    # Legacy installations may ignore the identity constraint.
                    raise
                # Fallback al endpoint legacy /mcp/rpc si está disponible
                # Keep legacy retries on the configured Aurora instance. A
                # packaged installation may use a different port and must
                # never fall back to an unrelated server on :7779.
                legacy_url = AURORA_MCP_URL.rstrip("/") + "/rpc"
                legacy_req = urllib.request.Request(
                    legacy_url, data=payload, headers=_upstream_headers(token, expected_user_id), method="POST"
                )
                with urllib.request.urlopen(legacy_req, timeout=timeout) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
        else:
            raise

    if "error" in data and data["error"]:
        raise RuntimeError(data["error"].get("message") or str(data["error"]))
    return data.get("result") or {}


async def _aurora_rpc(method: str, params: dict | None = None, timeout: float = 120.0, *, token: str | None = None, expected_user_id: int | None = None) -> dict:
    return await anyio.to_thread.run_sync(
        lambda: _aurora_rpc_sync(method, params, timeout, token=token, expected_user_id=expected_user_id)
    )


def _sanitize_gemini_schema(schema: object) -> dict:
    """Limpia un JSON Schema para que cumpla el subconjunto OpenAPI 3.0 estricto de Gemini."""
    if not isinstance(schema, dict):
        return {"type": "object", "properties": {}}

    cleaned: dict = {}
    for k, v in schema.items():
        if k in ("additionalProperties", "$schema", "default", "minimum", "maximum"):
            continue
        if k == "type":
            if isinstance(v, list):
                non_null = [x for x in v if x != "null"]
                cleaned["type"] = non_null[0] if non_null else "string"
            else:
                cleaned["type"] = v
        elif k == "properties" and isinstance(v, dict):
            cleaned["properties"] = {
                prop_name: _sanitize_gemini_schema(prop_val)
                for prop_name, prop_val in v.items()
            }
        elif k == "items" and isinstance(v, dict):
            cleaned["items"] = _sanitize_gemini_schema(v)
        elif k == "required" and isinstance(v, list):
            req_list = [r for r in v if isinstance(r, str)]
            if req_list:
                cleaned["required"] = req_list
        else:
            cleaned[k] = v

    if cleaned.get("type") == "object" and "properties" not in cleaned:
        cleaned["properties"] = {}
    if "type" not in cleaned:
        cleaned["type"] = "object"
        cleaned.setdefault("properties", {})
    return cleaned


def _refresh_catalog_sync(token: str) -> Catalog:
    """Build one atomic snapshot using the same Aurora identity for every list."""
    t0 = time.time()
    try:
        tools_res = _aurora_rpc_sync("tools/list", timeout=30.0, token=token)
        raw_tools = tools_res.get("tools") or []
        new_tools: list[types.Tool] = []
        new_aliases: dict[str, str] = {}
        new_schemas: dict[str, dict] = {}
        # Mapping dots to underscores is not injective. Never advertise an
        # ambiguous name: catalog order must not determine which tool runs.
        names = [t["name"] for t in raw_tools]
        aliases = Counter(name.replace(".", "_") for name in names)
        originals = Counter(names)
        for t in raw_tools:
            orig_name = t["name"]
            safe_name = orig_name.replace(".", "_")
            if aliases[safe_name] != 1 or originals[orig_name] != 1:
                log.error("Omitting ambiguous tool alias %s", safe_name)
                continue
            new_aliases[safe_name] = orig_name
            new_aliases[orig_name] = orig_name
            schema = _sanitize_gemini_schema(t.get("inputSchema") or {"type": "object", "properties": {}})
            new_schemas[safe_name] = schema
            new_schemas[orig_name] = schema
            new_tools.append(
                types.Tool(
                    name=safe_name,
                    description=(t.get("description") or "")[:500],
                    inputSchema=schema,
                )
            )
        res_data = _aurora_rpc_sync("resources/list", timeout=10.0, token=token)
        resources = [
            types.Resource(
                uri=r["uri"],
                name=r.get("name") or r["uri"],
                description=r.get("description"),
                mimeType=r.get("mimeType") or "application/json",
            )
            for r in (res_data.get("resources") or [])
        ]

        prm_data = _aurora_rpc_sync("prompts/list", timeout=10.0, token=token)
        prompts = [
            types.Prompt(
                name=p["name"],
                description=p.get("description"),
                arguments=[
                    types.PromptArgument(
                        name=a["name"],
                        description=a.get("description"),
                        required=bool(a.get("required")),
                    )
                    for a in (p.get("arguments") or [])
                ],
            )
            for p in (prm_data.get("prompts") or [])
        ]
        print(
            f"[Aurora MCP Gateway] Catalogo precargado en {time.time() - t0:.2f}s: "
            f"{len(new_tools)} tools, {len(resources)} resources, {len(prompts)} prompts",
            flush=True,
        )
        return Catalog(new_tools, new_aliases, new_schemas, resources, prompts)
    except Exception:
        # Upstream errors may contain secrets. Never retain a partial snapshot.
        log.warning("Could not refresh the Aurora catalog")
        raise


def _catalog_for_token_sync(token: str) -> Catalog:
    global _CATALOG_SEQUENCE
    key = _session_key(token)
    now = time.monotonic()
    with _CATALOG_LOCK:
        cached = _CATALOGS.get(key)
        if cached and cached[0] > now:
            _CATALOGS.move_to_end(key)
            return cached[1]
        _CATALOG_SEQUENCE += 1
        generation = _CATALOG_SEQUENCE
    catalog = _refresh_catalog_sync(token)
    with _CATALOG_LOCK:
        # A slower, older refresh must not overwrite a newer snapshot.
        current = _CATALOGS.get(key)
        if current and current[2] > generation:
            return current[1]
        _CATALOGS[key] = (now + _CATALOG_TTL, catalog, generation)
        _CATALOGS.move_to_end(key)
        while len(_CATALOGS) > _CATALOG_LIMIT:
            _CATALOGS.popitem(last=False)
    return catalog


def _current_catalog_sync() -> tuple[str, Catalog]:
    token = _BOUND_AURORA_TOKEN.get()
    if token is None:
        token = _get_aurora_token()
    return token, _catalog_for_token_sync(token)


async def _current_catalog() -> tuple[str, Catalog]:
    return await anyio.to_thread.run_sync(_current_catalog_sync)


async def handle_list_tools(ctx, params) -> types.ListToolsResult:
    _, catalog = await _current_catalog()
    return types.ListToolsResult(tools=catalog.tools)


async def handle_call_tool(ctx, params: types.CallToolRequestParams) -> types.CallToolResult:
    token, catalog = await _current_catalog()
    tool_name = catalog.aliases.get(params.name)
    if tool_name is None or not any(catalog.aliases.get(tool.name) == tool_name for tool in catalog.tools):
        return types.CallToolResult(
            content=[types.TextContent(type="text", text="Tool unavailable in the current catalog")],
            isError=True,
        )
    return await _call_resolved_tool(tool_name, params.arguments, token)


async def _call_resolved_tool(tool_name: str, arguments: dict | None, token: str) -> types.CallToolResult:
    print(f"[MCP RPC] tools/call -> {tool_name}", flush=True)
    try:
        result = await _aurora_rpc(
            "tools/call",
            {"name": tool_name, "arguments": arguments or {}},
            timeout=180.0,
            token=token,
        )
        content_items = []
        for item in result.get("content") or []:
            if item.get("type") == "image" and item.get("data"):
                content_items.append(
                    types.ImageContent(
                        type="image",
                        data=item["data"],
                        mimeType=item.get("mimeType") or "image/png",
                    )
                )
            else:
                content_items.append(
                    types.TextContent(
                        type="text",
                        text=str(item.get("text") or ""),
                    )
                )
        if not content_items:
            content_items.append(types.TextContent(type="text", text=""))
        return types.CallToolResult(
            content=content_items,
            isError=bool(result.get("isError")),
        )
    except Exception as exc:
        return types.CallToolResult(
            content=[types.TextContent(type="text", text=f"Error ejecutando {tool_name}: {exc}")],
            isError=True,
        )


async def handle_list_resources(ctx, params) -> types.ListResourcesResult:
    _, catalog = await _current_catalog()
    return types.ListResourcesResult(resources=catalog.resources)


async def handle_read_resource(ctx, params: types.ReadResourceRequestParams) -> types.ReadResourceResult:
    result = await _aurora_rpc("resources/read", {"uri": str(params.uri)})
    contents = [
        types.TextResourceContents(
            uri=c.get("uri") or str(params.uri),
            text=c.get("text") or "",
            mimeType=c.get("mimeType") or "application/json",
        )
        for c in (result.get("contents") or [])
    ]
    return types.ReadResourceResult(contents=contents)


async def handle_list_prompts(ctx, params) -> types.ListPromptsResult:
    _, catalog = await _current_catalog()
    return types.ListPromptsResult(prompts=catalog.prompts)


async def handle_get_prompt(ctx, params: types.GetPromptRequestParams) -> types.GetPromptResult:
    result = await _aurora_rpc(
        "prompts/get",
        {"name": params.name, "arguments": params.arguments or {}},
    )
    messages = [
        types.PromptMessage(
            role=m.get("role", "user"),
            content=types.TextContent(
                type="text",
                text=m.get("content", {}).get("text", "")
                if isinstance(m.get("content"), dict)
                else str(m.get("content") or ""),
            ),
        )
        for m in (result.get("messages") or [])
    ]
    return types.GetPromptResult(
        description=result.get("description"),
        messages=messages,
    )


lowlevel_server = Server(
    name="aurora",
    version="0.1.0",
    # Resolve header schemas through the asynchronous, identity-bound list.
    get_tool_input_schema=None,
    on_list_tools=handle_list_tools,
    on_call_tool=handle_call_tool,
    on_list_resources=handle_list_resources,
    on_read_resource=handle_read_resource,
    on_list_prompts=handle_list_prompts,
    on_get_prompt=handle_get_prompt,
)


class ASGIApp:
    """Wrapper para que Starlette Route invoque la funcion directamente como ASGI (scope, receive, send)."""

    def __init__(self, fn):
        self.fn = fn

    async def __call__(self, scope, receive, send):
        await self.fn(scope, receive, send)


security_settings = TransportSecuritySettings(enable_dns_rebinding_protection=False)

sse_transport = SseServerTransport(
    "/messages/",
    security_settings=security_settings,
)

stateful_manager = StreamableHTTPSessionManager(
    app=lowlevel_server,
    json_response=True,
    stateless=False,
    security_settings=security_settings,
)

stateless_manager = StreamableHTTPSessionManager(
    app=lowlevel_server,
    json_response=True,
    stateless=True,
    security_settings=security_settings,
)


def _make_profile_manager(profile):
    """Bind a separate stateless MCP server to one immutable profile."""
    async def list_profile_tools(ctx, params):
        _, catalog = await _current_catalog()
        return types.ListToolsResult(tools=profile.filter_tools(catalog.tools, catalog.aliases))

    async def call_profile_tool(ctx, params):
        token, catalog = await _current_catalog()
        resolved = profile.resolve_tool(params.name, catalog.aliases, catalog.tools)
        if resolved is None:
            return types.CallToolResult(
                content=[types.TextContent(type="text", text="Tool unavailable in this profile")],
                isError=True,
            )
        return await _call_resolved_tool(resolved, params.arguments, token)

    server = Server(
        name=f"aurora-{profile.name}",
        version="0.1.0",
        get_tool_input_schema=None,
        on_list_tools=list_profile_tools,
        on_call_tool=call_profile_tool,
    )
    return StreamableHTTPSessionManager(
        app=server, json_response=True, stateless=True,
        security_settings=security_settings,
    )


profile_managers = {name: _make_profile_manager(profile) for name, profile in PROFILES.items()}


async def profile_mcp_asgi(scope, receive, send):
    """Profiles support stateless HTTP POST only; session IDs and SSE are rejected."""
    name = scope.get("path_params", {}).get("profile", "")
    manager = profile_managers.get(name)
    if get_profile(name) is None or manager is None:
        await Response(status_code=404)(scope, receive, send)
        return
    if scope.get("method") != "POST":
        await Response(status_code=405, headers={"Allow": "POST"})(scope, receive, send)
        return
    headers = {key.lower() for key, _ in scope.get("headers", [])}
    query = parse_qs(scope.get("query_string", b"").decode("latin1"), keep_blank_values=True)
    if b"mcp-session-id" in headers or "session_id" in query:
        await Response("Sessions are not supported on profile endpoints", status_code=400)(scope, receive, send)
        return
    patched_scope = _patch_scope_headers(scope, "application/json, text/event-stream")
    await manager.handle_request(patched_scope, receive, send)


def _patch_scope_headers(scope: dict, required_accept: str, strip_session_id: bool = False) -> dict:
    headers = list(scope.get("headers", []))
    has_accept = False
    new_headers = []
    for k, v in headers:
        kl = k.lower()
        if strip_session_id and kl == b"mcp-session-id":
            continue
        if kl == b"accept":
            has_accept = True
            val = v.decode("latin1")
            if "application/json" not in val or "text/event-stream" not in val:
                val = f"{val}, {required_accept}"
            new_headers.append((k, val.encode("latin1")))
        else:
            new_headers.append((k, v))
    if not has_accept:
        new_headers.append((b"accept", required_accept.encode("latin1")))
    new_scope = dict(scope)
    new_scope["headers"] = new_headers
    return new_scope


async def handle_sse_stream(scope, receive, send):
    print(f"[SSE] handle_sse_stream llamado desde {scope.get('client')}", flush=True)
    first_body = True
    async def sse_send(message):
        nonlocal first_body
        if message["type"] == "http.response.start":
            hdrs = [(k, v) for k, v in message.get("headers", []) if k.lower() not in (b"cache-control", b"x-accel-buffering")]
            hdrs.append((b"cache-control", b"no-cache, no-transform"))
            hdrs.append((b"x-accel-buffering", b"no"))
            message = dict(message, headers=hdrs)
        elif message["type"] == "http.response.body":
            body = message.get("body", b"")
            if first_body and body:
                first_body = False
                # Cloudflare Edge buffer flush: Cloudflare acumula ~1-2KB antes de enviar chunks SSE.
                # Un comentario SSE ': <padding>' llena el buffer para forzar el flush inmediato.
                padding = b": " + (b" " * 2048) + b"\n\n"
                message = dict(message, body=padding + body)
        await send(message)

    try:
        async with sse_transport.connect_sse(scope, receive, sse_send) as streams:
            print("[SSE] connect_sse contexto entrado, corriendo lowlevel_server", flush=True)
            await lowlevel_server.run(
                streams[0],
                streams[1],
                lowlevel_server.create_initialization_options(),
            )
            print("[SSE] lowlevel_server terminó", flush=True)
    except Exception as e:
        print(f"[SSE Error] {e}", flush=True)


async def unified_mcp_asgi(scope, receive, send):
    if scope["type"] != "http":
        return

    method = scope["method"].upper()
    query_string = scope.get("query_string", b"").decode("latin1")
    query_params = parse_qs(query_string, keep_blank_values=True)

    # A profile selector must never silently fall back to the unrestricted server.
    if "profile" in query_params:
        values = query_params["profile"]
        if len(values) != 1 or not values[0]:
            await Response("Invalid profile", status_code=400)(scope, receive, send)
            return
        scoped = dict(scope, path_params={"profile": values[0]})
        await profile_mcp_asgi(scoped, receive, send)
        return

    if method == "HEAD":
        response = Response(
            status_code=200,
            headers={
                "Content-Type": "application/json",
                "Cache-Control": "no-cache",
            },
        )
        await response(scope, receive, send)
        return

    if method == "DELETE":
        response = Response(status_code=200)
        await response(scope, receive, send)
        return

    if "session_id" in query_params and method == "POST":
        await sse_transport.handle_post_message(scope, receive, send)
        return

    if method == "POST":
        headers_dict = {k.lower(): v.decode("latin1") for k, v in scope.get("headers", [])}
        req_sid = headers_dict.get(b"mcp-session-id")

        # Leer body una vez para loguear el metodo JSON-RPC y decidir enrutamiento
        body_chunks = []
        while True:
            msg = await receive()
            body_chunks.append(msg.get("body", b""))
            if not msg.get("more_body", False):
                break
        full_body = b"".join(body_chunks)

        rpc_method = None
        try:
            parsed = json.loads(full_body)
            if isinstance(parsed, dict):
                rpc_method = parsed.get("method")
        except Exception:
            pass
        print(f"[HTTP POST {scope.get('path')}] method={rpc_method} sid={req_sid}", flush=True)

        body_sent = False

        async def replay_receive():
            nonlocal body_sent
            if not body_sent:
                body_sent = True
                return {"type": "http.request", "body": full_body, "more_body": False}
            return {"type": "http.disconnect"}

        # Usar stateful_manager para initialize o cuando el session_id existe en memoria;
        # de lo contrario usar stateless_manager para nunca fallar con 400/404.
        use_stateful = (rpc_method == "initialize") or (
            req_sid is not None and req_sid in stateful_manager._server_instances
        )

        if not use_stateful:
            patched_scope = _patch_scope_headers(
                scope, "application/json, text/event-stream", strip_session_id=True
            )

            async def send_with_sid(message):
                if message["type"] == "http.response.start" and req_sid:
                    hdrs = list(message.get("headers", []))
                    if not any(k.lower() == b"mcp-session-id" for k, _ in hdrs):
                        hdrs.append((b"mcp-session-id", req_sid.encode("latin1")))
                    message = dict(message, headers=hdrs)
                await send(message)

            await stateless_manager.handle_request(patched_scope, replay_receive, send_with_sid)
            return

        patched_scope = _patch_scope_headers(
            scope, "application/json, text/event-stream", strip_session_id=(rpc_method == "initialize")
        )
        await stateful_manager.handle_request(patched_scope, replay_receive, send)
        return

    if method == "GET":
        headers_dict = {k.lower(): v.decode("latin1") for k, v in scope.get("headers", [])}
        if b"mcp-session-id" in headers_dict:
            response = Response(status_code=405, headers={"Allow": "POST, DELETE"})
            await response(scope, receive, send)
            return

        accept_val = headers_dict.get(b"accept", "")
        # Si no solicita text/event-stream (ej. navegador o healthcheck), devolver JSON con estado
        if "text/event-stream" not in accept_val:
            response = JSONResponse(
                {
                    "status": "ok",
                    "server": "aurora",
                    "transport": "streamable-http",
                }
            )
            await response(scope, receive, send)
            return

        await handle_sse_stream(scope, receive, send)
        return

    response = Response("Method Not Allowed", status_code=405)
    await response(scope, receive, send)


async def messages_asgi(scope, receive, send):
    if scope["type"] != "http":
        return
    await sse_transport.handle_post_message(scope, receive, send)


async def root_asgi(scope, receive, send):
    if scope["type"] != "http":
        return
    method = scope["method"].upper()
    if method in ("POST", "DELETE"):
        await unified_mcp_asgi(scope, receive, send)
        return
    response = JSONResponse(
        {
            "status": "ok",
            "server": "aurora",
            "endpoints": ["/sse", "/http", "/mcp"],
        }
    )
    await response(scope, receive, send)


@contextlib.asynccontextmanager
async def combined_lifespan(app):
    async with contextlib.AsyncExitStack() as stack:
        await stack.enter_async_context(stateful_manager.run())
        await stack.enter_async_context(stateless_manager.run())
        for manager in profile_managers.values():
            await stack.enter_async_context(manager.run())
        yield


mcp_endpoint = ASGIApp(unified_mcp_asgi)
messages_endpoint = ASGIApp(messages_asgi)
root_endpoint = ASGIApp(root_asgi)

async def _rest_tools(request):
    # Do not accept a query selector that the REST routes might otherwise ignore.
    if "profile" in request.query_params:
        return None
    profile_name = request.path_params.get("profile")
    profile = get_profile(profile_name) if profile_name is not None else None
    if profile_name is not None and profile is None:
        return None
    token, catalog = await _current_catalog()
    request.state.aurora_token = token
    request.state.aurora_catalog = catalog
    return profile.filter_tools(catalog.tools, catalog.aliases) if profile else catalog.tools


def _rest_resolve(request, name, tools):
    profile_name = request.path_params.get("profile")
    if profile_name is None:
        return request.state.aurora_catalog.aliases.get(name)
    profile = get_profile(profile_name)
    return profile.resolve_tool(name, request.state.aurora_catalog.aliases, tools) if profile else None


async def _rest_call(request, name, arguments):
    return await _aurora_rpc("tools/call", {"name": name, "arguments": arguments}, timeout=180.0,
                             token=request.state.aurora_token)


rest_openapi, rest_call = make_rest_endpoints(
    _rest_tools, _rest_resolve, _rest_call
)

async def pairing_capability(request):
    """Prove knowledge of the local admin secret without receiving it."""
    try:
        local = request.client and ipaddress.ip_address(request.client.host).is_loopback
    except ValueError:
        local = False
    if not local or any(name in request.headers for name in (
        "forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto",
    )):
        return Response(status_code=403)
    nonce = request.query_params.get("nonce", "")
    if len(request.query_params) != 1 or len(nonce) != 64 or any(c not in "0123456789abcdef" for c in nonce):
        return Response(status_code=400)
    secret = os.environ.get("MCP_GATEWAY_BEARER_TOKEN", "").strip()
    if not secret:
        return Response(status_code=503)
    proof = hmac.new(secret.encode(), b"vesper.gateway.pairing.v1\0" + nonce.encode(), hashlib.sha256).hexdigest()
    return JSONResponse({"version": 1, "proof": proof}, headers={"Cache-Control": "no-store"})

async def connect_page(request):
    headers = {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    }
    return FileResponse(pathlib.Path(__file__).with_name("connect.html"), media_type="text/html", headers=headers)


async def connect_script(request):
    name = request.url.path.removeprefix("/")
    if name not in {"qr-local.js", "connect-pairing.js"}:
        return Response(status_code=404)
    return FileResponse(pathlib.Path(__file__).with_name(name), media_type="text/javascript",
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


pairing_store = PairingStore()
# Aurora has tools that consult global active-user state rather than the caller.
# Token binding alone cannot prove their identity isolation; fail closed.
PAIRING_SCOPES_ENFORCED = False

routes = [
    Route("/_internal/pairing-capability", endpoint=pairing_capability, methods=["GET"]),
    Route("/connect", endpoint=connect_page, methods=["GET", "HEAD"]),
    Route("/qr-local.js", endpoint=connect_script, methods=["GET", "HEAD"]),
    Route("/connect-pairing.js", endpoint=connect_script, methods=["GET", "HEAD"]),
    Route("/profiles/{profile}/mcp", endpoint=ASGIApp(profile_mcp_asgi), methods=["GET", "POST", "DELETE", "HEAD"]),
    Route("/profiles/{profile}/openapi.json", endpoint=rest_openapi, methods=["GET"]),
    Route("/profiles/{profile}/api/v1/tools/call", endpoint=rest_call, methods=["POST"]),
    Route("/openapi.json", endpoint=rest_openapi, methods=["GET"]),
    Route("/api/v1/tools/call", endpoint=rest_call, methods=["POST"]),
    Route("/", endpoint=root_endpoint, methods=["GET", "POST", "DELETE", "HEAD"]),
    Route("/sse", endpoint=mcp_endpoint, methods=["GET", "POST", "DELETE", "HEAD"]),
    Route("/sse/", endpoint=mcp_endpoint, methods=["GET", "POST", "DELETE", "HEAD"]),
    Route("/http", endpoint=mcp_endpoint, methods=["GET", "POST", "DELETE", "HEAD"]),
    Route("/http/", endpoint=mcp_endpoint, methods=["GET", "POST", "DELETE", "HEAD"]),
    Route("/mcp", endpoint=mcp_endpoint, methods=["GET", "POST", "DELETE", "HEAD"]),
    Route("/mcp/", endpoint=mcp_endpoint, methods=["GET", "POST", "DELETE", "HEAD"]),
    Route("/messages", endpoint=messages_endpoint, methods=["POST"]),
    Route("/messages/", endpoint=messages_endpoint, methods=["POST"]),
    Route("/sse/messages", endpoint=messages_endpoint, methods=["POST"]),
    Route("/sse/messages/", endpoint=messages_endpoint, methods=["POST"]),
]
async def _pairing_identity():
    token = await anyio.to_thread.run_sync(_get_aurora_token)
    return _session_key(token) if token else None


routes.extend(pairing_routes(pairing_store, scopes_enforced=PAIRING_SCOPES_ENFORCED,
                             identity_provider=_pairing_identity))

class GatewayBearerGate:
    """Require a dedicated inbound token before exposing any MCP operation.

    An absent token disables MCP access by default. The public GET / route
    stays available as a non-sensitive liveness check.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        if scope.get("path") in ("/", "/connect", "/qr-local.js", "/connect-pairing.js", "/_internal/pairing-capability") and scope.get("method") in ("GET", "HEAD"):
            await self.app(scope, receive, send)
            return
        if scope.get("path") == "/api/v1/pairings/redeem" and scope.get("method") == "POST":
            await self.app(scope, receive, send)
            return
        secret = os.environ.get("MCP_GATEWAY_BEARER_TOKEN", "").strip()
        headers = {k.lower(): v.decode("latin1") for k, v in scope.get("headers", [])}
        presented = headers.get(b"authorization", "")
        admin = bool(secret) and hmac.compare_digest(presented.encode("utf-8"), f"Bearer {secret}".encode("utf-8"))
        if not admin and PAIRING_SCOPES_ENFORCED and presented.startswith("Bearer "):
            credential = pairing_store.resolve(presented.removeprefix("Bearer "))
            if (credential is not None and scope.get("method") == "POST"
                    and scope.get("path") == f"/profiles/{credential.scope}/mcp"):
                token = await anyio.to_thread.run_sync(_get_aurora_token)
                if token and credential.identity is not None and hmac.compare_digest(
                    _session_key(token), credential.identity
                ):
                    bound = _BOUND_AURORA_TOKEN.set(token)
                    try:
                        await self.app(scope, receive, send)
                    finally:
                        _BOUND_AURORA_TOKEN.reset(bound)
                    return
        if not admin:
            response = Response(status_code=401, headers={"WWW-Authenticate": "Bearer"})
            await response(scope, receive, send)
            return
        await self.app(scope, receive, send)


middleware = [Middleware(GatewayBearerGate)]

app = Starlette(
    routes=routes,
    middleware=middleware,
    lifespan=combined_lifespan,
)

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("MCP_GATEWAY_PORT", "8000")), log_level="info")

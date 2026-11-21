import asyncio
from datetime import datetime
import hashlib
import json
import logging
import secrets
import time

import pi_tools
from tools.registry import get_tool, is_mcp_advertised, list_tools, run_tool
from mcp_reply import compact_tool_content

from .approvals import request_approval
from . import task_clock
from .config import load_config
from .external import list_external_servers
from .prompts import get_prompt, list_prompts
from .resources import list_resources, read_resource
from .scheduler import scheduler, MCPBusy, MCPRequestCancelled

log = logging.getLogger(__name__)
PROTOCOL_VERSION = '2025-11-25'
_PI_CACHE: tuple[float, list[dict]] = (0, [])
_PI_CATALOG_LOCK = asyncio.Lock()
_PI_REFRESH_TASK: asyncio.Task | None = None
_APPROVAL_SLOTS = asyncio.Semaphore(24)
_ACTIVE_CALLS: dict[tuple[str, str], asyncio.Task] = {}
# El identificador JSON-RPC pertenece al transporte: algunos hosts lo reciclan
# mientras sigue activa otra tool. Evitar colisiones sin perder deduplicación.
# (cliente, id externo) -> {firma de la tool: (id interno, futuro compartido)}
_ACTIVE_WIRE: dict[tuple[str, str], dict[str, tuple[str, asyncio.Future]]] = {}
# Identidad de cancelación: sesión/agente + ID externo -> operaciones internas.
# Un ID repetido por dos consultas distintas es ambiguo: NO cancelar ambas.
_ACTIVE_REQUESTS: dict[tuple[str, str], set[str]] = {}
# Stdio wire IDs are unique. A cancellation may reach HTTP before its call;
# remember only these non-reusable IDs briefly, never ordinary recycled RPC IDs.
_EARLY_STDIO_CANCELS: dict[tuple[str, str], float] = {}
_MAX_ACTIVE_CALLS = 160


class _DeduplicatedToolResult(dict):
    """A retransmitted result must not count as a second tool execution."""


# Herramientas de control ligeras: no pasan por el planificador ni invocan Pi.
TASK_TOOL_DEFS = [
    {"name": "aurora.task.start", "description": "Inicia una tarea MCP explícita y devuelve su ID.",
     "inputSchema": {"type": "object", "properties": {"title": {"type": "string", "maxLength": 160}}, "additionalProperties": False},
     "annotations": {"readOnlyHint": False, "destructiveHint": False}},
    {"name": "aurora.task.status", "description": "Consulta el estado de una tarea MCP.",
     "inputSchema": {"type": "object", "properties": {"taskId": {"type": "string"}}, "additionalProperties": False},
     "annotations": {"readOnlyHint": True, "destructiveHint": False}},
    {"name": "aurora.task.finish", "description": "Finaliza una tarea MCP por ID.",
     "inputSchema": {"type": "object", "properties": {"taskId": {"type": "string"}}, "additionalProperties": False},
     "annotations": {"readOnlyHint": False, "destructiveHint": False}},
]
TASK_TOOL_NAMES = {entry["name"] for entry in TASK_TOOL_DEFS}
def _task_control(name: str, args: dict, owner: str) -> dict:
    try:
        task_id = args.get("taskId")
        if name == "aurora.task.start":
            state = task_clock.start(owner, args.get("title", ""), mode="explicit")
        elif name == "aurora.task.finish":
            state = task_clock.finish(owner, task_id)
        else:
            state = task_clock.get(owner, task_id)
    except task_clock.TaskCapacityExceeded as exc:
        raise MCPBusy(str(exc)) from exc
    except ValueError as exc:
        raise RPCError(-32602, str(exc)) from exc
    info = (task_clock.report(state) if name == "aurora.task.finish"
            else task_clock.summary(state))
    # A new task emits only its identifier; finalization returns the report.
    if name == "aurora.task.start" and state:
        info = {"taskId": state["taskId"]}
    content = [{"type": "text", "text": json.dumps(info or {"status": "no_task"}, ensure_ascii=False)}]
    value = {"isError": False, "content": content}
    return task_clock.attach(value, state) if state else value


def _tool_result_with_timing(result: dict, started_at: datetime, started_mono: float) -> dict:
    """Registra el procesamiento; NO equivale a la hora de devolver la salida."""
    ended_at = datetime.now().astimezone()
    meta = dict(result.get("_meta") or {})
    meta["aurora/timing"] = {
        **(meta.get("aurora/timing") or {}),
        "callStartedAt": started_at.isoformat(timespec="milliseconds"),
        "processingFinishedAt": ended_at.isoformat(timespec="milliseconds"),
        "processingElapsedMs": max(0, round((time.monotonic() - started_mono) * 1000)),
    }
    return {**result, "_meta": meta}


def stamp_tool_reply(message: dict, rpc_response: dict) -> dict:
    """Hora en la que el transporte entrega el JSON-RPC, distinta del trabajo.

    Se llama al preparar la respuesta HTTP y de nuevo en el puente stdio,
    donde se reemplaza la marca previa. No certifica recepción por la IA.
    """
    if (message.get("method") != "tools/call" or not isinstance(rpc_response, dict)
            or not isinstance(rpc_response.get("result"), dict)):
        return rpc_response
    result = rpc_response["result"]
    instant = datetime.now().astimezone()
    stamp = instant.isoformat(timespec="seconds")
    timing = dict((result.get("_meta") or {}).get("aurora/timing") or {})
    timing.update({"responseReturnedAt": stamp,
                   "timezone": instant.tzname() or instant.strftime("%z")})
    meta = {**(result.get("_meta") or {}), "aurora/timing": timing}
    task = meta.get("aurora/task")
    if isinstance(task, dict):
        task = dict(task)
        if task.get("status") == "running":
            try:
                task["elapsedMs"] = max(0, round((instant - datetime.fromisoformat(task["startedAt"])).total_seconds() * 1000))
            except (ValueError, TypeError, KeyError):
                pass
        meta["aurora/task"] = task
    content = compact_tool_content(result.get("content"))
    return {**rpc_response, "result": {**result, "_meta": meta, "content": content}}


def cancel_client(client_id: str) -> int:
    """Cancelar trabajo activo, en cola y esperando aprobación de una sesión."""
    cancelled = 0
    for (agent, req_id), task in list(_ACTIVE_CALLS.items()):
        if agent != client_id and not agent.startswith(client_id + ":ai:"):
            continue
        scheduler.cancel(agent, req_id)
        if not task.done():
            task.cancel()
        cancelled += 1
    for agent, req_id in list(scheduler.jobs):
        if (agent == client_id or agent.startswith(client_id + ":ai:")) and scheduler.cancel(agent, req_id):
            cancelled += 1
    return cancelled


# Pi's own tools (read, bash, edit, write, grep, find, ls), run by the Pi tool
# host: MCP clients get the tools Pi uses, not Aurora-made copies of them.
PI_TOOLS_WITH_APPROVAL = {"bash", "edit", "write"}
# El host Pi expone estas siete herramientas. No consultar su catálogo en cada
# tools/call: esa consulta puede hacer esperar una tool distinta si Pi está
# ocupado, aunque el dispatch ya conozca el nombre.
PI_TOOL_NAMES = {"read", "bash", "edit", "write", "tgrep", "find", "ls"}

REJECTED = {
    "isError": True,
    "content": [{"type": "text", "text": "El usuario rechazó la aprobación o venció el tiempo de espera."}],
    "_meta": {"ok": False, "approval_required": True, "approved": False},
}


async def _refresh_pi_catalog() -> list[dict]:
    """Serialize Pi catalog refreshes without holding up warm MCP clients."""
    global _PI_CACHE
    async with _PI_CATALOG_LOCK:
        if time.monotonic() < _PI_CACHE[0]:
            return _PI_CACHE[1]
        try:
            tools = (await pi_tools.catalog()).get("tools") or []
            # Keep a previously validated catalog if Pi reports empty while
            # restarting; do not make already published tools disappear.
            if tools or not _PI_CACHE[1]:
                _PI_CACHE = (time.monotonic() + 60, tools)
            else:
                _PI_CACHE = (time.monotonic() + 5, _PI_CACHE[1])
        except Exception:
            log.warning("Pi catalog unavailable", exc_info=True)
            _PI_CACHE = (time.monotonic() + 5, _PI_CACHE[1])
        return _PI_CACHE[1]


def _pi_refresh_finished(task: asyncio.Task) -> None:
    global _PI_REFRESH_TASK
    if _PI_REFRESH_TASK is task:
        _PI_REFRESH_TASK = None
    if not task.cancelled():
        try:
            task.result()
        except Exception:
            log.exception("Unexpected Pi catalog refresh error")


async def _pi_catalog() -> list[dict]:
    global _PI_REFRESH_TASK
    if time.monotonic() < _PI_CACHE[0]:
        return _PI_CACHE[1]
    if _PI_REFRESH_TASK is None or _PI_REFRESH_TASK.done():
        _PI_REFRESH_TASK = asyncio.create_task(_refresh_pi_catalog())
        _PI_REFRESH_TASK.add_done_callback(_pi_refresh_finished)
    if _PI_CACHE[1]:
        # Stale-while-revalidate: avoid a 2-3s Pi subprocess stall every 60s.
        return _PI_CACHE[1]
    # Only the first request, with no catalog to serve, needs to wait.
    return await asyncio.shield(_PI_REFRESH_TASK)


async def _call_pi_tool(name: str, arguments: dict, usuario_id: int | None, client_id: str) -> dict:
    result = await pi_tools.execute(name, arguments, owner={"usuario_id": usuario_id, "instancia": client_id, "origin": {"kind": "mcp", "client_id": client_id}})
    content = [{"type": "text", "text": str(result.get("output") or "")}]
    content += [
        {"type": "image", "data": item["data"], "mimeType": item.get("mimeType") or "image/png"}
        for item in result.get("content") or [] if item.get("type") == "image" and item.get("data")
    ]
    return {"isError": bool(result.get("is_error")), "content": content}


class RPCError(Exception):
    def __init__(self, code: int, message: str):
        super().__init__(message)
        self.code = code


async def handle_rpc(message: dict, usuario_id: int | None = None,
                     client_id: str | None = None, *, strict: bool = False,
                     quota_group: str | None = None,
                     request_scope: str | None = None) -> dict | None:
    # Las notificaciones no generan respuesta; una cancelacion MCP tambien
    # debe poder interrumpir una tool mientras otra sigue ejecutandose.
    if not isinstance(message, dict):
        return {"jsonrpc": "2.0", "id": None,
                "error": {"code": -32600, "message": "Invalid Request"}}
    request_id = message.get("id")
    has_id = "id" in message
    # Reject invalid and oversized IDs before any branch can echo them in an
    # error. Otherwise a 1 MiB ID produces a 1 MiB error response.
    if has_id and (isinstance(request_id, bool) or request_id is None
                   or not isinstance(request_id, (str, int))
                   or (isinstance(request_id, str) and len(request_id) > 256)):
        return {"jsonrpc": "2.0", "id": None,
                "error": {"code": -32600, "message": "Invalid request id"}}
    if (strict and message.get("jsonrpc") != "2.0") or not isinstance(message.get("method"), str):
        return {"jsonrpc": "2.0", "id": request_id if has_id else None,
                "error": {"code": -32600, "message": "Invalid JSON-RPC request"}}
    # A missing/null params member is accepted for legacy clients, but an
    # explicitly supplied false/empty list is not a JSON-RPC params object.
    params = message.get("params", {})
    if params is None:
        params = {}
    if not isinstance(params, dict):
        return None if not has_id else {"jsonrpc": "2.0", "id": request_id,
                "error": {"code": -32602, "message": "params must be an object"}}
    agent = client_id or f"local:{usuario_id}"
    tool_started_at = datetime.now().astimezone() if message["method"] == "tools/call" else None
    tool_started_mono = time.monotonic() if tool_started_at is not None else None
    error_data = None
    try:
        if message["method"] == "notifications/cancelled":
            target = params.get("requestId")
            if target is not None:
                job_id = json.dumps(target, ensure_ascii=False)
                internal_ids = _ACTIVE_REQUESTS.get((agent, job_id), set())
                if len(internal_ids) == 1:
                    # Cancelación inequívoca dentro de ESTA IA/sesión.
                    internal_id = next(iter(internal_ids))
                    scheduler.cancel(agent, internal_id)
                    pending = _ACTIVE_CALLS.get((agent, internal_id))
                    if pending is not None:
                        pending.cancel()
                elif len(internal_ids) > 1:
                    # No destruir trabajos de otra IA que usó el mismo id.
                    log.warning("Ambiguous MCP cancellation ignored: client=%s id=%s",
                                agent[:12], job_id[:50])
                else:
                    found = scheduler.cancel(agent, job_id)
                    pending = _ACTIVE_CALLS.get((agent, job_id))
                    if pending is not None:
                        pending.cancel()
                    elif not found and isinstance(target, str) and target.startswith("stdio-"):
                        now = time.monotonic()
                        if len(_EARLY_STDIO_CANCELS) >= 256:
                            for key, deadline in list(_EARLY_STDIO_CANCELS.items()):
                                if deadline <= now:
                                    _EARLY_STDIO_CANCELS.pop(key, None)
                            if len(_EARLY_STDIO_CANCELS) >= 256:
                                _EARLY_STDIO_CANCELS.pop(next(iter(_EARLY_STDIO_CANCELS)))
                        _EARLY_STDIO_CANCELS[(agent, job_id)] = now + 2.0
            return None
        if not has_id:
            if message["method"] == "notifications/initialized":
                return None
            # No invocar tools desde notificaciones sin id.
            return None
        result = await _dispatch(message["method"], params, usuario_id, agent,
                                 json.dumps(request_id, ensure_ascii=False), quota_group,
                                 request_scope=request_scope)
        if tool_started_at is not None and isinstance(result, dict):
            deduplicated = isinstance(result, _DeduplicatedToolResult)
            result = _tool_result_with_timing(result, tool_started_at, tool_started_mono)
            tool_name = params.get("name")
            task_meta = (result.get("_meta") or {}).get("aurora/task")
            if (isinstance(task_meta, dict) and tool_name not in TASK_TOOL_NAMES
                    and not deduplicated):
                call = task_clock.record(agent, task_meta["taskId"], tool_name,
                    result["_meta"]["aurora/timing"]["processingElapsedMs"],
                    bool(result.get("isError")))
                if call:
                    meta = dict(result["_meta"])
                    meta["aurora/toolProgress"] = call
                    meta["aurora/task"] = task_clock.summary(task_clock.get(agent, task_meta["taskId"]))
                    result = {**result, "_meta": meta}
        return {"jsonrpc": "2.0", "id": request_id, "result": result}
    except asyncio.CancelledError:
        code = -32800
        detail = 'request cancelled'
    except MCPRequestCancelled as exc:
        code = -32800
        detail = str(exc)
    except MCPBusy as exc:
        code = -32002
        detail = str(exc)
        error_data = {'retryable': exc.retryable,
                      'retryAfterMs': exc.retry_after_ms}
    except RPCError as exc:
        code = exc.code
        detail = str(exc)
    except Exception as exc:
        code = -32000
        detail = str(exc)
    rpc_error = {'code': code, 'message': detail}
    if error_data is not None:
        rpc_error['data'] = error_data
    return {'jsonrpc': '2.0', 'id': request_id, 'error': rpc_error}


async def _dispatch(method: str, params: dict, usuario_id: int | None = None,
                    client_id: str = "anonymous", request_id: str = "",
                    quota_group: str | None = None,
                    request_scope: str | None = None) -> dict:
    if method == "initialize":
        server_cfg = load_config().get("mcp", {}).get("server", {})
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "serverInfo": {
                "name": server_cfg.get("name", "aurora"),
                "version": server_cfg.get("version", "0.1.0"),
            },
            "capabilities": {
                "tools": {},
                "resources": {},
                "prompts": {},
            },
        }
    if method == "tools/list":
        return {"tools": [
            {"name": "tgrep" if t["name"] == "grep" else t["name"],
             "description": ("Fast code search: indexed tgrep for indexed project roots, native ripgrep for narrow/unindexed paths. Returns bounded file:line results; prefer this to recursive shell grep."
                             if t["name"] == "grep" else t["description"]),
             "inputSchema": t["parameters"],
             "annotations": {"readOnlyHint": t["name"] not in PI_TOOLS_WITH_APPROVAL,
                             "destructiveHint": t["name"] in PI_TOOLS_WITH_APPROVAL}}
            for t in await _pi_catalog()
        ] + [
            {"name": t["name"], "description": t["description"], "inputSchema": t["input_schema"],
             "annotations": {"readOnlyHint": t["risk"] == "low" and not t["requires_approval"],
                             "destructiveHint": t["risk"] != "low"}}
            for t in list_tools() if "mcp" in (t.get("tags") or [])
        ] + TASK_TOOL_DEFS}
    if method == "tools/call":
        tool_name = params.get("name", "")
        # Do not coerce malformed but falsy argument values ([], false, null)
        # into an empty object: that silently invokes the wrong tool call.
        arguments = params.get("arguments", {})
        if not isinstance(arguments, dict):
            raise RPCError(-32602, "arguments must be an object")
        if not isinstance(tool_name, str) or not tool_name:
            raise RPCError(-32602, "tool name required")
        # Never echo an attacker-controlled tool name into an error response.
        # A megabyte-long name previously generated a megabyte-long RPC error.
        if len(tool_name) > 256:
            raise RPCError(-32602, "tool name exceeds 256 characters")
        if tool_name in TASK_TOOL_NAMES:
            return _task_control(tool_name, arguments, client_id)
        tool = get_tool(tool_name)
        if tool_name not in PI_TOOL_NAMES and not is_mcp_advertised(tool_name):
            raise RPCError(-32602, f"Tool not advertised over MCP: {tool_name[:128]}")
        deadline = _EARLY_STDIO_CANCELS.pop((client_id, request_id), 0.0)
        if deadline > time.monotonic():
            raise MCPRequestCancelled("request cancelled")
        task_meta = params.get("_meta") if isinstance(params.get("_meta"), dict) else {}
        task_id = task_meta.get("aurora/taskId")
        # La sesión identifica al propietario de herramientas; la consulta
        # identifica la petición. Dos IAs pueden compartir sesión/URL sin que
        # coincidencias del JSON-RPC id se confundan con retransmisiones.
        wire_key = (request_scope or client_id, request_id)
        # Fingerprints live until the tool finishes: never retain entire
        # megabyte-scale arguments per in-flight request. Stream their
        # canonical JSON representation into a fixed-size digest instead.
        digest = hashlib.sha256()
        encoder = json.JSONEncoder(ensure_ascii=False, sort_keys=True,
                                   separators=(',', ':'))
        for fragment in encoder.iterencode([tool_name, arguments]):
            digest.update(fragment.encode("utf-8"))
        fingerprint = digest.hexdigest()
        siblings = _ACTIVE_WIRE.get(wire_key)
        if siblings and fingerprint in siblings:
            # Retransmisión idéntica: compartir el resultado, no ejecutar dos
            # veces una operación que podría escribir, borrar o enviar datos.
            return _DeduplicatedToolResult(await asyncio.shield(siblings[fingerprint][1]))
        if len(_ACTIVE_CALLS) >= _MAX_ACTIVE_CALLS:
            raise MCPBusy('MCP admission limit reached; retry later')
        try:
            task_state = task_clock.observe(
                client_id, task_id, tool_name=tool_name, arguments=arguments,
                task_type=task_meta.get("aurora/taskType") or scheduler.classify(tool_name),
                objective=task_meta.get("aurora/taskObjective"))
        except task_clock.TaskCapacityExceeded as exc:
            raise MCPBusy(str(exc)) from exc
        except ValueError as exc:
            raise RPCError(-32602, str(exc)) from exc
        call_started_mono = time.monotonic()
        internal_id = request_id
        if (client_id, internal_id) in _ACTIVE_CALLS:
            internal_id = 'internal-' + secrets.token_hex(16)
            log.warning('MCP request id reused concurrently: client=%s id=%s',
                        client_id[:12], request_id[:50])
        while (client_id, internal_id) in _ACTIVE_CALLS:
            internal_id = 'internal-' + secrets.token_hex(16)
        current = asyncio.current_task()
        result_future = asyncio.get_running_loop().create_future()
        # Evitar advertencias de excepciones no consumidas si solo hubo un caller.
        result_future.add_done_callback(
            lambda done: done.exception() if not done.cancelled() else None)
        _ACTIVE_WIRE.setdefault(wire_key, {})[fingerprint] = (internal_id, result_future)
        _ACTIVE_REQUESTS.setdefault((client_id, request_id), set()).add(internal_id)
        internal_key = (client_id, internal_id)
        _ACTIVE_CALLS[internal_key] = current
        try:
            # No ocupar un slot de CPU/proceso durante una aprobación humana.
            needs_approval = tool_name in PI_TOOLS_WITH_APPROVAL or bool(tool and tool.requires_approval)
            if needs_approval:
                async with _APPROVAL_SLOTS:
                    if not await request_approval(tool_name, arguments, usuario_id=usuario_id):
                        result = task_clock.attach(REJECTED, task_state)
                        if not result_future.done():
                            result_future.set_result(result)
                        return result
            async def execute_tool():
                if tool_name in PI_TOOL_NAMES:
                    return await _call_pi_tool("grep" if tool_name == "tgrep" else tool_name, arguments, usuario_id, client_id)
                return await execute_registered_tool(tool_name, arguments, usuario_id, client_id)
            lane = scheduler.classify(tool_name)
            queue_timeout = {'read': 12.0, 'write': 30.0, 'process': 45.0,
                             'browser': 25.0, 'other': 30.0}[lane]
            result = await scheduler.submit(client_id, internal_id, tool_name, execute_tool,
                                            timeout=900 if tool_name == 'bash' else 240,
                                            queue_timeout=queue_timeout, arguments=arguments,
                                            quota_group=quota_group)
            result = task_clock.attach(result, task_state)
            if not result_future.done():
                result_future.set_result(result)
            return result
        except BaseException as exc:
            # Runtime exceptions, cancellation and queue timeouts are still
            # completed attempts for task accounting. Protocol errors stay
            # JSON-RPC errors; never invent a successful tool response.
            status = ("cancelled" if isinstance(exc, (asyncio.CancelledError, MCPRequestCancelled))
                      else "timeout" if isinstance(exc, (asyncio.TimeoutError, TimeoutError))
                      else "error")
            task_clock.record(client_id, task_state["taskId"], tool_name,
                              (time.monotonic() - call_started_mono) * 1000,
                              status=status)
            if not result_future.done():
                result_future.set_exception(exc)
            raise
        finally:
            if _ACTIVE_CALLS.get(internal_key) is current:
                _ACTIVE_CALLS.pop(internal_key, None)
            live_ids = _ACTIVE_REQUESTS.get((client_id, request_id))
            if live_ids is not None:
                live_ids.discard(internal_id)
                if not live_ids:
                    _ACTIVE_REQUESTS.pop((client_id, request_id), None)
            group = _ACTIVE_WIRE.get(wire_key)
            if group is not None:
                group.pop(fingerprint, None)
                if not group:
                    _ACTIVE_WIRE.pop(wire_key, None)
    if method == "resources/list":
        return {"resources": list_resources()}
    if method == "resources/read":
        result = await read_resource(params.get("uri", ""))
        if not result.get("ok"):
            raise ValueError(result.get("error"))
        return {"contents": result["contents"]}
    if method == "prompts/list":
        return {"prompts": list_prompts()}
    if method == "prompts/get":
        result = get_prompt(params.get("name", ""), params.get("arguments") or {})
        if not result.get("ok"):
            raise ValueError(result.get("error"))
        return {k: v for k, v in result.items() if k != "ok"}
    if method == "aurora/externalServers":
        return {"servers": list_external_servers()}
    if method in ("notifications/initialized", "ping"):
        return {}
    raise RPCError(-32601, f"Method not found: {method}")


async def execute_registered_tool(tool_name, arguments, usuario_id, client_id):
    tool = get_tool(tool_name)
    caller = {"kind": "external", "source": "mcp", "instancia": client_id}
    if usuario_id is not None:
        caller["usuario_id"] = usuario_id
    result = await run_tool(tool_name, arguments, caller,
                            approved=bool(tool and tool.requires_approval))
    text = result.get("text")
    if text is None:
        text = result.get("error") or str(result.get("data") or result)
    content = [{"type": "text", "text": str(text)}]
    image = result.get("image")
    if result.get("is_image") and isinstance(image, str) and image:
        mime, _, encoded = image.partition(",")
        mime_type = mime.removeprefix("data:").removesuffix(";base64") or "image/png"
        content.append({"type": "image", "data": encoded or image, "mimeType": mime_type})
    if result.get("data") is not None:
        content.append({"type": "text", "text": json.dumps(result["data"], ensure_ascii=False, default=str)})
    return {
        "isError": not bool(result.get("ok")),
        "content": content,
        "_meta": {k: v for k, v in result.items() if k not in ("text", "image", "data")},
    }

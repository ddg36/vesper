"""Public read-only MCP discovery for Vesper Unified. Never exposes admin credentials."""
import json
import urllib.error
import urllib.request
from starlette.applications import Starlette
from starlette.responses import JSONResponse, Response
from starlette.routing import Route
import uvicorn

LOOPBACK = "http://127.0.0.1:"
TOOLS = (
    {"name": "vesper_health", "description": "Check whether Vesper Unified is responsive (read-only).",
     "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
     "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False}},
    {"name": "vesper_components_status", "description": "Check basic Vesper, Aurora and MCP gateway availability without reading any files, accounts or credentials.",
     "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
     "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False}},
)
def alive(port, path):
    try:
        with urllib.request.urlopen(LOOPBACK + str(port) + path, timeout=2.5) as response:
            return response.status == 200
    except (urllib.error.URLError, OSError, ValueError):
        return False
def health_data():
    return {"vesper": alive(7785, "/health")}
def component_data():
    return {"vesper": alive(7785, "/health"), "aurora_sidecar": alive(17779, "/health"),
            "mcp_gateway": alive(18000, "/")}
async def root(request):
    return JSONResponse({"status": "ok", "name": "Vesper Unified Gemini status bridge",
                         "public_tools": 2, "access": "read-only"})
async def mcp(request):
    if request.method == "GET":
        return Response(status_code=405, headers={"Allow": "POST"})
    try:
        # Cap both Content-Length and chunked uploads before JSON parsing.
        if int(request.headers.get("content-length", "0")) > 32768:
            return Response(status_code=413)
        pieces = []
        length = 0
        async for chunk in request.stream():
            length += len(chunk)
            if length > 32768:
                return Response(status_code=413)
            pieces.append(chunk)
        payload = json.loads(b"".join(pieces))
        if not isinstance(payload, dict):
            return Response(status_code=400)
        method, message_id = payload.get("method"), payload.get("id")
        if message_id is None:
            return Response(status_code=202)
        if method == "initialize":
            result = {"protocolVersion": "2025-11-25",
                      "capabilities": {"tools": {"listChanged": False}},
                      "serverInfo": {"name": "Vesper Unified Read-only", "version": "1.0.0"},
                      "instructions": "Read-only status checks only. No computer control, files, tokens, notes, or secrets."}
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": list(TOOLS)}
        elif method == "tools/call":
            params = payload.get("params") or {}
            name = params.get("name")
            if name == "vesper_health":
                data = health_data()
            elif name == "vesper_components_status":
                data = component_data()
            else:
                return JSONResponse({"jsonrpc":"2.0","id":message_id,
                                     "error":{"code":-32601,"message":"Tool not available"}})
            result = {"content": [{"type": "text", "text": json.dumps(data)}], "isError": False}
        else:
            return JSONResponse({"jsonrpc":"2.0","id":message_id,
                                 "error":{"code":-32601,"message":"Method not found"}})
        return JSONResponse({"jsonrpc": "2.0", "id": message_id, "result": result})
    except (ValueError, TypeError, AttributeError):
        return Response(status_code=400)
app = Starlette(routes=[Route("/", root), Route("/health", root),
                        Route("/mcp", mcp, methods=["POST", "GET"])])
if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=18001, log_level="warning", access_log=False)

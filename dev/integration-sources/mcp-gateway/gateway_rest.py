"""Authenticated REST adapter for the gateway's existing MCP tool catalog."""

import os
from urllib.parse import urlsplit

from starlette.responses import JSONResponse


def _public_server():
    """Use only an explicitly configured HTTPS origin, never request headers."""
    value = os.environ.get("MCP_GATEWAY_PUBLIC_URL", "").strip()
    try:
        url = urlsplit(value)
        if (url.scheme != "https" or not url.hostname or url.username is not None
                or url.password is not None or url.path not in ("", "/")
                or url.query or url.fragment or url.port == 0):
            return None
    except ValueError:
        return None
    return value.rstrip("/")


def make_rest_endpoints(get_tools, resolve_name, call_tool):
    """Build handlers using the gateway catalog and its existing upstream RPC path."""

    async def openapi(request):
        tools = await get_tools(request)
        if tools is None:
            return JSONResponse({"error": "Unknown profile"}, status_code=404)
        variants = [
            {
                "type": "object",
                "required": ["name", "arguments"],
                "additionalProperties": False,
                "properties": {
                    "name": {"type": "string", "enum": [tool.name]},
                    "arguments": tool.input_schema,
                },
                "description": tool.description or "",
            }
            for tool in tools
        ]
        request_schema = {"oneOf": variants} if variants else {
            "type": "object", "description": "Tool catalog is unavailable or empty."
        }
        document = {
            "openapi": "3.1.0",
            "info": {"title": "Vesper MCP Gateway REST API", "version": "1.0.0"},
            "security": [{"bearerAuth": []}],
            "components": {"securitySchemes": {"bearerAuth": {
                "type": "http", "scheme": "bearer"
            }}},
            "paths": {(f"/profiles/{request.path_params['profile']}/api/v1/tools/call"
                       if 'profile' in request.path_params else "/api/v1/tools/call"): {"post": {
                "operationId": "callTool",
                "summary": "Call a tool in the current MCP catalog",
                "requestBody": {"required": True, "content": {"application/json": {
                    "schema": request_schema
                }}},
                "responses": {
                    "200": {"description": "MCP tool result", "content": {
                        "application/json": {"schema": {"type": "object"}}
                    }},
                    "400": {"description": "Invalid request or unknown tool"},
                    "401": {"description": "Invalid or missing bearer token"},
                    "502": {"description": "Upstream MCP request failed"},
                    "404": {"description": "Unknown profile"},
                },
            }}},
        }
        server = _public_server()
        if server:
            document["servers"] = [{"url": server}]
        return JSONResponse(document)

    async def call(request):
        try:
            payload = await request.json()
        except (ValueError, UnicodeDecodeError):
            return JSONResponse({"error": "Invalid JSON body"}, status_code=400)
        if (not isinstance(payload, dict) or set(payload) - {"name", "arguments"}
                or not isinstance(payload.get("name"), str)
                or not payload["name"]
                or not isinstance(payload.get("arguments"), dict)):
            return JSONResponse({"error": "Expected name and arguments object"}, status_code=400)

        tools = await get_tools(request)
        if tools is None:
            return JSONResponse({"error": "Unknown profile"}, status_code=404)
        if payload["name"] not in {tool.name for tool in tools}:
            return JSONResponse({"error": "Unknown tool"}, status_code=400)
        name = resolve_name(request, payload["name"], tools)
        if name is None:
            return JSONResponse({"error": "Unknown tool"}, status_code=400)
        try:
            result = await call_tool(request, name, payload["arguments"])
        except Exception:
            return JSONResponse({"error": "Upstream tool request failed"}, status_code=502)
        return JSONResponse(result)

    return openapi, call

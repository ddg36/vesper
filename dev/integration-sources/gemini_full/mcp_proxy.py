"""Authenticated streamable HTTP MCP relay to the existing Vesper Unified gateway.

OAuth identities are checked on every request. The administrator gateway token
never leaves loopback; Google receives only a short-lived scoped OAuth token.
"""
import asyncio
import json
from pathlib import Path
import httpx
from starlette.responses import JSONResponse, Response
import auth

UPSTREAM="http://127.0.0.1:18000/mcp"
GATEWAY_SECRET=Path.home()/"AppData/Local/vesper/secrets/mcp-gateway-token.txt"
def unauthorized(path="/mcp"):
    metadata = ("/.well-known/oauth-protected-resource/vesper/mcp"
                if path == "/vesper/mcp" else "/.well-known/oauth-protected-resource/mcp")
    challenge = 'Bearer resource_metadata="' + auth.PUBLIC + metadata + '", scope="vesper:full"'
    return Response(status_code=401,headers={
        "WWW-Authenticate":challenge,
        "Cache-Control":"no-store",
    })

async def health(request):
    return JSONResponse({"status":"ready","name":"Vesper Unified for Gemini",
                         "mode":"OAuth 2.1, owner-approved, full MCP"})

async def mcp(request):
    bearer=request.headers.get("authorization","")
    if not bearer.startswith("Bearer ") or len(bearer)>300:
        return unauthorized(request.url.path)
    if not await asyncio.to_thread(auth.check_access,bearer[7:]):
        return unauthorized(request.url.path)
    if request.method!="POST":
        return Response(status_code=405,headers={"Allow":"POST"})
    length=0
    body=[]
    async for chunk in request.stream():
        length+=len(chunk)
        if length>12*1024*1024:
            return Response(status_code=413)
        body.append(chunk)
    content=b"".join(body)
    try:
        rpc=json.loads(content)
        if not isinstance(rpc,(dict,list)):
            return Response(status_code=400)
    except (ValueError,UnicodeError):
        return Response(status_code=400)

    # An upstream MCP gateway uses its own bearer credential, never Gemini's.
    if not GATEWAY_SECRET.is_file():
        return Response(status_code=503)
    secret=GATEWAY_SECRET.read_text(encoding="utf-8").strip()
    if not secret:
        return Response(status_code=503)
    headers={
        "Authorization":"Bearer "+secret,
        "Accept":"application/json, text/event-stream",
        "Content-Type":"application/json",
    }
    for key in ("mcp-method","mcp-name","mcp-session-id","mcp-protocol-version","last-event-id"):
        value=request.headers.get(key)
        if value and len(value)<1024:
            headers[key]=value
    try:
        async with httpx.AsyncClient(trust_env=False,timeout=httpx.Timeout(195,connect=4),
                                     follow_redirects=False) as client:
            upstream=await client.post(UPSTREAM,content=content,headers=headers)
        if len(upstream.content)>16*1024*1024:
            return Response(status_code=502)
        outgoing={"Cache-Control":"no-store"}
        for header in ("mcp-session-id","mcp-protocol-version"):
            if header in upstream.headers:
                outgoing[header]=upstream.headers[header]
        return Response(upstream.content,status_code=upstream.status_code,
                        media_type=upstream.headers.get("content-type","application/json"),
                        headers=outgoing)
    except (httpx.RequestError,httpx.TimeoutException):
        return Response(status_code=502)

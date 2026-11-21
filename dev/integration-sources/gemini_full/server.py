"""Vesper Unified authenticated Gemini ingress. Local-only staging ports.

Public :18003 must be placed behind an HTTPS tunnel only after end-to-end tests.
Local :18004 is never tunneled; it is the explicit owner consent surface.
"""
import asyncio
import os
import sys
import importlib.util
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import uvicorn
from starlette.applications import Starlette
from starlette.routing import Route
from starlette.middleware import Middleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
import auth
import oauth
import mcp_proxy

PUBLIC_PORT=int(os.environ.get("VESPER_GEMINI_PORT","18003"))
LOCAL_PORT=oauth.LOCAL_PORT
# Preserve the existing diagnostic endpoint while Gemini links the full app.
legacy_path=Path(__file__).resolve().parents[1] / "gemini_status" / "server.py"
legacy_spec=importlib.util.spec_from_file_location("vesper_gemini_status_legacy",legacy_path)
legacy=importlib.util.module_from_spec(legacy_spec)
legacy_spec.loader.exec_module(legacy)
public_app=Starlette(
    routes=[Route("/",mcp_proxy.health),Route("/health",mcp_proxy.health),
            Route("/mcp",mcp_proxy.mcp,methods=["POST","GET","DELETE"]),
            Route("/status/mcp",legacy.mcp,methods=["POST","GET"]),
            Route("/vesper/mcp",mcp_proxy.mcp,methods=["POST","GET","DELETE"]),
            *oauth.PUBLIC_ROUTES])
local_app=Starlette(
    routes=oauth.LOCAL_ROUTES,
    middleware=[Middleware(TrustedHostMiddleware,
                           allowed_hosts=["127.0.0.1","localhost"])])
async def run():
    # Neither listener binds to LAN; only the specifically chosen public
    # port is eligible for an external HTTPS tunnel.
    servers=[]
    for port,app in ((PUBLIC_PORT,public_app),(LOCAL_PORT,local_app)):
        config=uvicorn.Config(app,host="127.0.0.1",port=port,
                             access_log=False,log_level="warning")
        servers.append(uvicorn.Server(config))
    await asyncio.gather(*(server.serve() for server in servers))
if __name__=="__main__":
    asyncio.run(run())

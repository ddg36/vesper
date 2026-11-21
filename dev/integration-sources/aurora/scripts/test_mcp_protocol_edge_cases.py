"""MCP edge-case breakers, synthetic in-memory transport only."""
import asyncio, json, pathlib, sys, tempfile, time
import httpx
from litestar import Litestar
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/"src"))
from mcp import protocol, router

async def main():
    response=await protocol.handle_rpc({"jsonrpc":"2.0","id":"I"*(1024*1024),
           "method":"no-such-method"},client_id="fake",strict=True)
    encoded=json.dumps(response)
    print(json.dumps({"case":"1MiB_rpc_id_unknown_method",
         "response_chars":len(encoded),"code":response.get("error",{}).get("code")}),flush=True)
    assert len(encoded)<512, "UNBOUNDED_RPC_ID_ERROR_REFLECTION"

    for value in ([], False, 0, ""):
        invalid = await protocol.handle_rpc({"jsonrpc":"2.0","id":200,
            "method":"ping","params":value},client_id="fake",strict=True)
        code = invalid.get("error", {}).get("code")
        print(json.dumps({"case":"falsy_malformed_params","kind":type(value).__name__,
                          "error":code}),flush=True)
        assert code == -32602, "MALFORMED_PARAMS_SILENTLY_ACCEPTED"

    old_sessions,old_file,old_prune=(router._SESSIONS,router._SESSION_FILE,router._NEXT_SESSION_PRUNE)
    with tempfile.TemporaryDirectory(prefix="mcp-expired-test-") as folder:
        try:
            router._SESSIONS={}
            router._SESSION_FILE=pathlib.Path(folder)/"sessions.json"
            app=Litestar(route_handlers=[router.mcp_streamable,router.mcp_rpc])
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                         base_url="http://mcp.test") as client:
                init=await client.post("/mcp",json={"jsonrpc":"2.0","id":1,
                        "method":"initialize","params":{"protocolVersion":"2025-11-25",
                        "capabilities":{},"clientInfo":{"name":"expired-test","version":"1"}}})
                assert init.status_code==200
                sid=init.headers["mcp-session-id"]
                router._SESSIONS[sid]=(None,time.monotonic()-router._SESSION_TTL-3)
                router._NEXT_SESSION_PRUNE=time.monotonic()+100
                data={"jsonrpc":"2.0","id":2,"method":"ping"}
                results=[(await client.post(path,headers={"Mcp-Session-Id":sid},
                         json=data)).status_code for path in ("/mcp","/mcp/rpc")]
                print(json.dumps({"case":"expired_session_between_sweeps",
                    "http_codes":results}),flush=True)
                assert results==[404,404], "EXPIRED_SESSIONS_ACCEPTED"
        finally:
            router._SESSIONS,router._SESSION_FILE,router._NEXT_SESSION_PRUNE=(
                old_sessions,old_file,old_prune)
    print("MCP_EDGE_BREAKERS_PASS",flush=True)

if __name__=="__main__":asyncio.run(main())

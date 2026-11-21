"""Synthetic MCP session and routing performance regressions."""
import asyncio
import json
import pathlib
import sys
import tempfile
import time
from unittest.mock import patch
import httpx
from litestar import Litestar
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/"src"))
from mcp import router

async def main():
    original=router._SESSIONS,router._SESSION_FILE,router._NEXT_SESSION_CHECKPOINT
    with tempfile.TemporaryDirectory(prefix="aurora-session-stress-") as tmp:
        try:
            router._SESSIONS={}
            router._SESSION_FILE=pathlib.Path(tmp)/"sessions.json"
            app=Litestar(route_handlers=[router.mcp_streamable,router.mcp_rpc,router.mcp_terminate])
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                            base_url="http://mcp.test") as client:
                resp=await client.post("/mcp",json={"jsonrpc":"2.0","id":1,
                    "method":"initialize","params":{"protocolVersion":"2025-11-25",
                    "capabilities":{},"clientInfo":{"name":"session-qc","version":"1"}}})
                assert resp.status_code==200,resp.text
                sid=resp.headers["mcp-session-id"]
                headers={"Mcp-Session-Id":sid}
                router._SESSIONS[sid]=(None,time.monotonic()-router._SESSION_TTL+60)
                router._NEXT_SESSION_CHECKPOINT=0
                before=router._SESSIONS[sid][1]
                called=await client.post("/mcp/rpc",headers=headers,
                    json={"jsonrpc":"2.0","id":2,"method":"ping"})
                assert called.status_code==200, called.text
                age=time.monotonic()-router._SESSIONS[sid][1]
                persisted=json.loads(router._SESSION_FILE.read_text())
                print(json.dumps({"case":"legacy_mcp_session_refresh",
                    "updated":router._SESSIONS[sid][1]>before,
                    "age_seconds":round(age,3),
                    "checkpoint_age_seconds":round(time.time()-persisted[sid][1],3)}),flush=True)
                assert age<1 and time.time()-persisted[sid][1]<2
                assert (await client.delete("/mcp",headers=headers)).status_code==204

            # The 1024-session cap is normal, not adversarial.
            # 20K no-expiry requests must not pay for 20M session comparisons.
            now=time.monotonic()
            router._SESSIONS={f"fake-{i}":(None,now) for i in range(1024)}
            start=time.perf_counter()
            for _ in range(20000):
                router._prune_sessions()
            spent=(time.perf_counter()-start)*1000
            print(json.dumps({"case":"20k_session_prunes_1024_sessions",
                "elapsed_ms":round(spent,2),"sessions":len(router._SESSIONS)}),flush=True)
            assert spent<300,"SESSION_PRUNING_O_N_PER_CALL"

        finally:
            router._SESSIONS,router._SESSION_FILE,router._NEXT_SESSION_CHECKPOINT=original
    print("MCP_SESSION_STRESS_PASS")

if __name__=="__main__":asyncio.run(main())

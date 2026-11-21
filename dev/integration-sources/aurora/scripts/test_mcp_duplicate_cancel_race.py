"""Cancellation races with duplicate MCP requests; no real tool operations."""
import asyncio
from collections import Counter
import json
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch
import httpx
from litestar import Litestar
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"src"))
from mcp import protocol,router,task_clock

async def main():
    original=router._SESSION_FILE,router._SESSIONS
    with tempfile.TemporaryDirectory(prefix="mcp-cancel-race-") as folder:
        try:
            router._SESSION_FILE=Path(folder)/"sessions.json"
            router._SESSIONS={}
            app=Litestar(route_handlers=[router.mcp_streamable,router.mcp_terminate])
            started=asyncio.Event()
            release=asyncio.Event()
            executed=0
            async def fake_execute(*_args,**_kwargs):
                nonlocal executed
                executed+=1
                started.set()
                await release.wait()
                return {"output":"completed","is_error":False}
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                         base_url="http://mcp.test",timeout=5) as client:
                response=await client.post("/mcp",json={"jsonrpc":"2.0","id":1,
                       "method":"initialize","params":{"protocolVersion":"2025-11-25",
                       "capabilities":{},"clientInfo":{"name":"cancel-race","version":"1"}}})
                assert response.status_code==200
                sid=response.headers["mcp-session-id"]
                h={"Mcp-Session-Id":sid,"X-Aurora-Agent-Id":"synthetic-duplicate-cancel"}
                body={"jsonrpc":"2.0","id":99,"method":"tools/call",
                     "params":{"name":"read","arguments":{"path":"fake-file"}}}
                with patch("pi_tools.execute",new=fake_execute):
                    first=asyncio.create_task(client.post("/mcp",headers=h,json=body))
                    await asyncio.wait_for(started.wait(),1)
                    clones=[asyncio.create_task(client.post("/mcp",headers=h,json=body))
                            for _ in range(7)]
                    await asyncio.sleep(.06)
                    canceled=await client.post("/mcp",headers=h,json={
                          "jsonrpc":"2.0","method":"notifications/cancelled",
                          "params":{"requestId":99}})
                    assert canceled.status_code==202
                    release.set()
                    replies=await asyncio.wait_for(asyncio.gather(first,*clones),3)
                results=Counter(str(r.json().get("error",{}).get("code")) for r in replies)
                agent_keys=[(o,s) for (o,s) in task_clock._TASKS if o.startswith(sid)]
                state=task_clock._TASKS[agent_keys[0]]
                print(json.dumps({"case":"cancel_8_same_id_inflight","executions":executed,
                     "rpc_codes":dict(results),"observed_calls":state["toolCalls"],
                     "completed_calls":state["completedCalls"],
                     "failed_calls":state["failedCalls"],
                     "remaining_active":len(protocol._ACTIVE_CALLS),
                     "remaining_scheduler":len(protocol.scheduler.jobs)}),flush=True)
                assert executed==1
                assert results.get("-32800")==8,"DEDUPLICATE_CANCEL_NOT_PROPAGATED"
                assert state["toolCalls"]==state["completedCalls"]==state["failedCalls"]==1
                assert not protocol._ACTIVE_CALLS and not protocol.scheduler.jobs
                assert (await client.delete("/mcp",headers=h)).status_code==204
                assert not any(owner.startswith(sid) for owner,_ in task_clock._TASKS)
        finally:
            router._SESSION_FILE,router._SESSIONS=original
    print("MCP_DUPLICATE_CANCELLATION_PASS")

if __name__=="__main__":asyncio.run(main())

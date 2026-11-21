"""A closed MCP session must release its task-clock state, including AI sub-owners."""
import asyncio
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
    old_sessions,old_file=router._SESSIONS,router._SESSION_FILE
    with tempfile.TemporaryDirectory(prefix="mcp-session-task-") as d:
        try:
            router._SESSIONS={}
            router._SESSION_FILE=Path(d)/"sessions.json"
            app=Litestar(route_handlers=[router.mcp_streamable,router.mcp_terminate])
            async def fake_execute(*_a,**_kw): return {"output":"synthetic","is_error":False}
            with patch("pi_tools.execute",new=fake_execute):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                base_url="http://mcp.test") as client:
                    before=len(task_clock._TASKS)
                    calls=0
                    for i in range(120):
                        init=await client.post("/mcp",json={"jsonrpc":"2.0","id":1,
                            "method":"initialize","params":{"protocolVersion":"2025-11-25",
                            "capabilities":{},"clientInfo":{"name":"test","version":"1"}}})
                        assert init.status_code==200,init.status_code
                        sid=init.headers["mcp-session-id"]
                        headers={"Mcp-Session-Id":sid,"X-Aurora-Agent-Id":f"fake-agent-{i}"}
                        resp=await client.post("/mcp",headers=headers,json={"jsonrpc":"2.0","id":2,
                            "method":"tools/call","params":{"name":"read","arguments":{
                            "path":f"fake-file-{i}.txt"}}})
                        assert not resp.json().get("error"),resp.json().get("error")
                        calls+=1
                        close=await client.delete("/mcp",headers=headers)
                        assert close.status_code==204,close.status_code
                    leaked=len(task_clock._TASKS)-before
                    print(json.dumps({"case":"120_closed_sessions_with_tasks",
                        "calls":calls,"sessions":len(router._SESSIONS),
                        "retained_task_states":leaked,
                        "retained_owner_states":len(task_clock._CURRENT)}),flush=True)
                    assert leaked==0,"CLOSED_SESSION_TASK_MEMORY_LEAK"
        finally:
            router._SESSIONS,router._SESSION_FILE=old_sessions,old_file
    print("MCP_SESSION_TASK_CLEANUP_PASS",flush=True)

if __name__=="__main__":asyncio.run(main())

"""No-session legacy MCP RPC churn must not exhaust the shared task clock."""
import asyncio, json, pathlib, sys
from unittest.mock import patch
import httpx
from litestar import Litestar
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/"src"))
from mcp import router,protocol,task_clock

async def main():
    app=Litestar(route_handlers=[router.mcp_rpc])
    async def mock_execute(*args,**kwargs):return {"output":"synthetic","is_error":False}
    before=len(task_clock._TASKS)
    errors=[]
    with patch("pi_tools.execute",new=mock_execute):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                    base_url="http://synthetic.test") as client:
            for i in range(2100):
                response=await client.post("/mcp/rpc",json={"jsonrpc":"2.0","id":1,
                    "method":"tools/call","params":{"name":"read",
                    "arguments":{"path":f"synthetic-{i}.txt"}}})
                result=response.json()
                if response.status_code != 200 or result.get("error") or result.get("result",{}).get("isError"):
                    errors.append((i,result.get("error",{}).get("code")))
    retained=len(task_clock._TASKS)-before
    print(json.dumps({"case":"2100_legacy_one_shot_tools",
       "errors":errors[:3],"calls":2100,"retained_task_records":retained,
       "active_calls":len(protocol._ACTIVE_CALLS),"scheduler_jobs":len(protocol.scheduler.jobs)}),
       flush=True)
    assert not errors
    assert retained==0,"LEGACY_ONE_SHOT_TASK_CLOCK_LEAK"
    print("MCP_ONE_SHOT_LEAK_PASS")

if __name__=="__main__":asyncio.run(main())

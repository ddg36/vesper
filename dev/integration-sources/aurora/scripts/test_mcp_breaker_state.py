"""Fail-first MCP protocol lifecycle tests using entirely fictitious tools."""
import asyncio
import json
from pathlib import Path
import sys
import time
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"src"))
from mcp import protocol,task_clock

async def fake_execute(*args,**kwargs):
    return {"output":"synthetic-success","is_error":False}

async def main():
    with patch("pi_tools.execute",new=fake_execute):
        # Invalid argument containers must be rejected, never coerced to {}.
        for idx,bad in enumerate(([],False,0,"",None)):
            response=await protocol.handle_rpc({
                "jsonrpc":"2.0","id":idx+1,"method":"tools/call",
                "params":{"name":"read","arguments":bad}},client_id=f"invalid-{idx}",strict=True)
            code=response.get("error",{}).get("code")
            print(json.dumps({"case":"invalid_args","value_type":type(bad).__name__,"error":code}),
                  flush=True)
            assert code==-32602, ("INVALID_ARGUMENT_COERCION",type(bad).__name__,code)

        # Active task count must be consistent with the allowed 1024 MCP sessions.
        durations=[]
        for i in range(600):
            begin=time.perf_counter()
            response=await protocol.handle_rpc({
                "jsonrpc":"2.0","id":i+100,"method":"tools/call",
                "params":{"name":"read","arguments":{"path":f"synthetic-{i}"}}},
                client_id=f"synthetic-agent-{i}",strict=True)
            assert not response.get("error"),(i,response.get("error"))
            durations.append((time.perf_counter()-begin)*1000)
        first=task_clock.get("synthetic-agent-0")
        last=task_clock.get("synthetic-agent-599")
        print(json.dumps({"case":"600_running_task_lifecycle",
            "first_survives":bool(first),"last_survives":bool(last),
            "retained":len(task_clock._TASKS),
            "calls_early_mean_ms":round(sum(durations[:64])/64,3),
            "calls_late_mean_ms":round(sum(durations[-64:])/64,3)},separators=(",",":")),
            flush=True)
        assert first is not None, "ACTIVE_TASK_EVICTED_AT_512"
        assert last is not None
        print("MCP_ADVERSARIAL_STATE_PASS",flush=True)

if __name__=="__main__":
    asyncio.run(main())

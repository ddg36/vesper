"""Adversarial MCP invariants. Synthetic tool calls; no production mutation."""
import asyncio
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from mcp import protocol, router, task_clock

async def main():
    async def fake_execute(name, args, owner=None):
        await asyncio.sleep(.07)
        return {"output":"fictitious", "is_error":False}
    req={"jsonrpc":"2.0","id":1,"method":"tools/call",
         "params":{"name":"read","arguments":{"path":"fake-shared-file"}}}
    with patch("pi_tools.execute",new=fake_execute):
        replies=await asyncio.gather(*(protocol.handle_rpc(req,client_id="duplicate-test-agent",
                                   request_scope="fixed-agent",strict=True) for _ in range(8)))
    state=task_clock.get("duplicate-test-agent")
    print(json.dumps({"case":"8_identical_inflight_rpc_ids","responses":len(replies),
                      "tool_calls":state["toolCalls"],"completed":state["completedCalls"],
                      "failed":state["failedCalls"]}),flush=True)
    assert state["toolCalls"]==state["completedCalls"]==1, "DUPLICATE_ACCOUNTING_BROKEN"

    with TemporaryDirectory() as tmp:
        old_file, old_sessions=router._SESSION_FILE,router._SESSIONS
        try:
            router._SESSION_FILE=Path(tmp)/"sessions.json"
            router._SESSIONS={}
            origin_mono=router.time.monotonic()
            origin_real=router.time.time()
            offsets=[0]
            with patch.object(router.time,"monotonic",new=lambda:origin_mono+offsets[0]),patch.object(
                router.time,"time",new=lambda:origin_real+offsets[0]):
                router._SESSIONS["live-session"]=(None,router.time.monotonic())
                router._save_sessions()
                offsets[0]=9*3600
                # Active connection regularly used, no new sessions initialized.
                router._SESSIONS["live-session"]=(None,router.time.monotonic())
                router._checkpoint_sessions()
                reloaded=router._load_sessions()
                print(json.dumps({"case":"active_session_reload_after_9h",
                                  "survives":bool(reloaded.get("live-session"))}),flush=True)
                assert "live-session" in reloaded,"ACTIVE_SESSION_DROPPED_ON_RESTART"
        finally:
            router._SESSION_FILE,router._SESSIONS=old_file,old_sessions

    for i,bad in enumerate(([],{},0,False)):
        resp=await protocol.handle_rpc({"jsonrpc":"2.0","id":200+i,"method":"tools/call",
            "params":{"name":"aurora.task.status","arguments":{"taskId":bad}}},
            client_id="task-control-malformed",strict=True)
        code=resp.get("error",{}).get("code")
        print(json.dumps({"case":"malformed_control_task_id","type":type(bad).__name__,
                          "code":code}),flush=True)
        assert code==-32602,"TASK_CONTROL_INVALID_ERROR"
    print("ADVERSARIAL_INVARIANTS_PASS",flush=True)

if __name__=="__main__": asyncio.run(main())

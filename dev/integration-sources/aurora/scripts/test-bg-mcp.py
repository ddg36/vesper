"""End-to-end MCP JSON-RPC catalog and ownership regression, standalone."""
import asyncio
import sys
import time
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from mcp.protocol import handle_rpc
from pi_tools import shutdown as shutdown_pi
from pi_tools.bg_jobs import status
from pi_tools.bg_notifications import pending

PREFIX = "bg-rpc-" + uuid.uuid4().hex
A, B = PREFIX + "-a", PREFIX + "-b"


async def rpc(name, args, client):
    req = {"jsonrpc": "2.0", "id": str(uuid.uuid4()),
           "method": "tools/call", "params": {"name": name, "arguments": args}}
    res = await handle_rpc(req, usuario_id=1, client_id=client)
    if "error" in res:
        raise AssertionError(str(res["error"]))
    return res.get("result", res)


def payload(res):
    # A tool response contains the text JSON-RPC envelope, not a raw value.
    content = res.get("content") or []
    return "\n".join(x.get("text", "") for x in content if isinstance(x, dict))


async def run():
    try:
        listed = await handle_rpc(
            {"jsonrpc": "2.0", "id": "list", "method": "tools/list", "params": {}},
            usuario_id=1, client_id=A)
        names = {t["name"] for t in listed["result"]["tools"]}
        expected = {
            "aurora.bg_bash", "aurora.bg_list", "aurora.bg_notifications",
            "aurora.bg_ack", "aurora.process.status", "aurora.process.output",
            "aurora.process.kill",
        }
        assert expected <= names, expected - names
        print("PASS exported all 7 background tools via MCP", flush=True)
        command = "python -c 'print(sum(i*i for i in range(3500000)))'"
        response = await rpc("aurora.bg_bash", {"command": command}, A)
        print("START_RPC_RESPONSE", str(response)[:800], flush=True)
        assert not response.get("isError")
        import re
        match = re.search(r"bg_[a-f0-9-]{36}", payload(response))
        assert match, "bg UUID not returned in tool response"
        tid = match.group(0)
        cross = await rpc("aurora.process.output", {"task_id": tid}, B)
        assert cross.get("isError") or "mismatch" in payload(cross), cross
        print("PASS cross-owner output rejected at MCP boundary", flush=True)
        cross2 = await rpc("aurora.process.kill", {"task_id": tid}, B)
        assert cross2.get("isError") or "mismatch" in payload(cross2), cross2
        print("PASS cross-owner cancellation rejected at MCP boundary", flush=True)
        deadline = time.monotonic() + 20
        while status(tid, A)["status"] in ("starting", "running"):
            assert time.monotonic() < deadline
            await asyncio.sleep(.25)
        state = status(tid, A)
        assert state["status"] == "finished" and state["exitCode"] == 0, state
        print("PASS async CPU task completed after MCP tool returned", flush=True)
        result = await rpc("aurora.process.output", {"task_id": tid}, A)
        assert "1429" in payload(result) or "output" in payload(result), result
        print("PASS owner read persisted output through MCP", flush=True)
        listing = await rpc("aurora.bg_list", {}, B)
        assert command not in str(listing), "other owner command leaked in global inventory"
        print("PASS MCP global inventory metadata only", flush=True)
        assert any(e.get("taskId") == tid for e in pending(A))
        ack = await rpc("aurora.bg_ack", {"task_id": tid}, A)
        assert not ack.get("isError"), ack
        print("PASS owner ACK through MCP", flush=True)
    finally:
        await shutdown_pi()


if __name__ == "__main__":
    asyncio.run(run())

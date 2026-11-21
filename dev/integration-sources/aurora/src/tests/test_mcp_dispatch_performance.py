"""Three independent MCP calls execute concurrently; no multitool wrapper."""
import asyncio
import sys
import time
from unittest.mock import AsyncMock, patch

sys.path.insert(0, "src")
from mcp import protocol


async def main():
    started = []

    async def fake_execute(name, arguments, owner=None):
        started.append((name, arguments.get("path")))
        await asyncio.sleep(.35 if arguments.get("path") in ("slow-a", "slow-b") else .01)
        return {"output": "ok", "is_error": False}

    with patch("pi_tools.execute", new=fake_execute):
        calls = [
            {"jsonrpc": "2.0", "id": n, "method": "tools/call",
             "params": {"name": "read", "arguments": {"path": path}}}
            for n, path in enumerate(["slow-a", "slow-b", "fast"], 1)
        ]
        t = time.monotonic()
        responses = await asyncio.gather(*(protocol.handle_rpc(call, client_id="agent-A",
                strict=True) for call in calls))
        elapsed = time.monotonic() - t
        assert elapsed < .62, f"tools/call were serialized: {elapsed:.3f}s"
        assert [r["id"] for r in responses] == [1, 2, 3]
        assert all(not r["result"]["isError"] for r in responses), responses
        print(f"MCP_THREE_INDEPENDENT_TOOLS_OK {elapsed:.3f}s")

    with patch("pi_tools.catalog", new=AsyncMock(side_effect=RuntimeError("Pi catalog busy"))), patch(
            "pi_tools.execute", new=AsyncMock(return_value={"is_error": False, "output": "done"})):
        t = time.monotonic()
        result = await protocol.handle_rpc({"jsonrpc": "2.0", "id": 4, "method": "tools/call",
                 "params": {"name": "read", "arguments": {"path": "test"}}},
                 client_id="agent-A", strict=True)
        assert not result["result"]["isError"], result
        print(f"PI_CALL_WITHOUT_CATALOG_OK {(time.monotonic()-t)*1000:.2f}ms")


asyncio.run(main())

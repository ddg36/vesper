"""The MCP server exposes Pi's own tools (not Aurora copies); bash/edit/write ask first."""

import asyncio
import sys
from unittest.mock import AsyncMock, patch

sys.path.insert(0, "src")

from mcp import protocol  # noqa: E402
from tools.builtin import register_builtin_tools  # noqa: E402
from tools.registry import get_tool  # noqa: E402

CATALOG = {"tools": [
    {"name": name, "description": f"pi {name}", "parameters": {"type": "object", "properties": {}}}
    for name in ("read", "bash", "edit", "write", "grep", "find", "ls")
]}


async def main():
    register_builtin_tools()
    execute = AsyncMock(return_value={"ok": True, "is_error": False, "output": "hi"})
    approval = AsyncMock(return_value=False)
    with (
        patch("pi_tools.catalog", new=AsyncMock(return_value=CATALOG)),
        patch("pi_tools.execute", new=execute),
        patch.object(protocol, "request_approval", new=approval),
    ):
        listed = await protocol.handle_rpc({"id": 1, "method": "tools/list"})
        names = [t["name"] for t in listed["result"]["tools"]]
        assert names[:7] == ["read", "bash", "edit", "write", "tgrep", "find", "ls"], names
        assert "grep" not in names, names
        assert not any(get_tool(name) for name in ("aurora.shell.run", "aurora.workspace.read", "aurora.workspace.list", "aurora.workspace.search"))
        assert "aurora.browser.open" in names

        read = await protocol.handle_rpc({"id": 2, "method": "tools/call", "params": {"name": "read", "arguments": {"path": "x"}}})
        assert read["result"]["isError"] is False
        assert read["result"]["content"] == [{"type": "text", "text": "hi"}]
        assert "processingFinishedAt" in read["result"]["_meta"]["aurora/timing"]
        approval.assert_not_awaited()

        bash = await protocol.handle_rpc({"id": 3, "method": "tools/call", "params": {"name": "bash", "arguments": {"command": "ls"}}})
        assert bash["result"]["isError"] and bash["result"]["_meta"]["approved"] is False
        approval.assert_awaited_once()
        assert execute.await_count == 1

        search = await protocol.handle_rpc({"id": 5, "method": "tools/call", "params": {"name": "tgrep", "arguments": {"pattern": "Valid reusable icons"}}})
        assert search["result"]["isError"] is False, search
        assert execute.call_args.args[0] == "grep", execute.call_args
        assert execute.await_count == 2
        old_search = await protocol.handle_rpc({"id": 6, "method": "tools/call", "params": {"name": "grep", "arguments": {"pattern": "legacy"}}})
        assert "error" in old_search, old_search

    with patch("pi_tools.catalog", new=AsyncMock(side_effect=RuntimeError("no node"))):
        listed = await protocol.handle_rpc({"id": 4, "method": "tools/list"})
        assert "aurora.browser.open" in [t["name"] for t in listed["result"]["tools"]]
    print("ok")


asyncio.run(main())

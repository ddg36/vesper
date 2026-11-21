"""Tool output survives both wrappers, even when a client reads content[0]."""
import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mcp import protocol
from tools import builtin
from tools.registry import get_tool, is_mcp_advertised, list_tools
from scripts.aurora_mcp_stdio import stamp_stdio_reply_time


class OutputContract(unittest.IsolatedAsyncioTestCase):
    def test_actual_output_first_one_text_preserves_media_errors(self):
        image = {"type": "image", "data": "AAAA", "mimeType": "image/png"}
        resource = {"type": "resource_link", "uri": "file:///output.txt", "name": "output"}
        source = {"jsonrpc": "2.0", "id": 1, "result": {"isError": True, "content": [
            {"type": "text", "text": "[Aurora | TAREA INICIADA AUTOMÁTICAMENTE] taskId=old"},
            image, {"type": "text", "text": "Actual tool error"}, resource,
            {"type": "text", "text": "diagnostic detail"},
            {"type": "text", "text": "[Aurora | tarea activa] ID=old"},
            {"type": "text", "text": "[Aurora | hora de respuesta] old"},
        ]}}
        expected = [{"type": "text", "text": "Actual tool error\ndiagnostic detail"}, image, resource]
        http = protocol.stamp_tool_reply({"method": "tools/call"}, source)
        stdio = stamp_stdio_reply_time(http)
        repeated = protocol.stamp_tool_reply({"method": "tools/call"}, stdio)
        for response in (http, stdio, repeated):
            self.assertEqual(response["result"]["content"], expected)
            self.assertIs(response["result"]["content"][1], image)
            self.assertTrue(response["result"]["isError"])
        self.assertEqual(len(source["result"]["content"]), 7)

    def test_legacy_banner_prefixed_to_real_text_does_not_eat_output(self):
        source = {"jsonrpc": "2.0", "id": 3, "result": {"isError": False, "content": [
            {"type": "text", "text": "[Aurora | tarea activa] ID=old\nActual file content"},
            {"type": "text", "text": "[Aurora | hora de respuesta] old"},
            {"type": "text", "text": "second block"},
        ]}}
        reply = protocol.stamp_tool_reply({"method": "tools/call"}, source)
        self.assertEqual(reply["result"]["content"], [
            {"type": "text", "text": "Actual file content\nsecond block"}])

    async def test_mcp_allowlist_matches_published_registry(self):
        builtin.register_builtin_tools()
        with patch.object(protocol, "_pi_catalog", new=AsyncMock(return_value=[])):
            catalog = await protocol.handle_rpc({"jsonrpc": "2.0", "id": 11,
                                                 "method": "tools/list"})
        published = {item["name"] for item in catalog["result"]["tools"]}
        for tool in list_tools():
            self.assertEqual(is_mcp_advertised(tool["name"]),
                             tool["name"] in published, tool["name"])
        self.assertNotIn("aurora.process.kill", published)
        self.assertIn("aurora.services.health", published)

    async def test_expired_pi_catalog_uses_stale_data_without_blocking(self):
        import asyncio
        import time
        old_cache = protocol._PI_CACHE
        old_task = protocol._PI_REFRESH_TASK
        stale = [{"name": "read", "description": "cached",
                  "parameters": {"type": "object"}}]
        started = asyncio.Event()
        resume = asyncio.Event()
        async def slow_catalog():
            started.set()
            await resume.wait()
            return {"tools": stale}
        try:
            protocol._PI_CACHE = (time.monotonic() - 1, stale)
            protocol._PI_REFRESH_TASK = None
            with patch("pi_tools.catalog", new=AsyncMock(side_effect=slow_catalog)) as mock:
                first = await asyncio.wait_for(protocol._pi_catalog(), timeout=.1)
                self.assertEqual(first, stale)
                await asyncio.wait_for(started.wait(), timeout=1)
                second = await asyncio.wait_for(protocol._pi_catalog(), timeout=.1)
                self.assertEqual(second, stale)
                self.assertEqual(mock.await_count, 1)
                resume.set()
                await asyncio.wait_for(protocol._PI_REFRESH_TASK, timeout=1)
                self.assertGreater(protocol._PI_CACHE[0], time.monotonic())
        finally:
            resume.set()
            task = protocol._PI_REFRESH_TASK
            if task is not None and not task.done():
                await task
            protocol._PI_CACHE = old_cache
            protocol._PI_REFRESH_TASK = old_task

    async def test_services_health_is_advertised_and_callable(self):
        builtin.register_builtin_tools()
        self.assertIsNotNone(get_tool("aurora.services.health"))
        self.assertTrue(is_mcp_advertised("aurora.services.health"))
        self.assertFalse(is_mcp_advertised("aurora.process.kill"))
        self.assertIn("aurora.services.health", {t["name"] for t in list_tools()})
        with patch.object(protocol, "_pi_catalog", new=AsyncMock(return_value=[])):
            catalog = await protocol.handle_rpc({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        self.assertIn("aurora.services.health", {t["name"] for t in catalog["result"]["tools"]})
        with patch.object(builtin, "discover_providers", new=AsyncMock(return_value=[])):
            reply = await protocol.handle_rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
                "params": {"name": "aurora.services.health", "arguments": {}}}, client_id="health-test")
        self.assertNotIn("error", reply)
        self.assertFalse(reply["result"]["isError"])
        self.assertIn("Aurora: online", reply["result"]["content"][0]["text"])


    async def test_early_stdio_cancellation_is_bounded_and_safe_for_reused_ids(self):
        from mcp import protocol
        client = "stdio-cancel-race-test"
        execution = AsyncMock(return_value={"isError": False,
            "content": [{"type": "text", "text": "synthetic_result"}]})
        with patch.object(protocol, "_call_pi_tool", new=execution):
            early = {"jsonrpc": "2.0", "method": "notifications/cancelled",
                     "params": {"requestId": "stdio-unique-123"}}
            self.assertIsNone(await protocol.handle_rpc(early, client_id=client))
            call = {"jsonrpc": "2.0", "id": "stdio-unique-123", "method": "tools/call",
                    "params": {"name": "read", "arguments": {"path": "synthetic"}}}
            reply = await protocol.handle_rpc(call, client_id=client)
            self.assertEqual(reply["error"]["code"], -32800)
            execution.assert_not_awaited()
            self.assertFalse(protocol._EARLY_STDIO_CANCELS)

            # Integer RPC IDs are legitimately reused, so never tombstone them.
            await protocol.handle_rpc({"jsonrpc": "2.0",
                "method": "notifications/cancelled",
                "params": {"requestId": 987}}, client_id=client)
            call["id"] = 987
            reply = await protocol.handle_rpc(call, client_id=client)
            self.assertEqual(reply["result"]["content"][0]["text"], "synthetic_result")
            execution.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()

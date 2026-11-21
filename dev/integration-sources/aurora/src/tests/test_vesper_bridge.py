"""Tests: no real Vesper process, token or user data required."""
import asyncio
import json
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from tools import vesper_bridge as bridge
from tools.registry import get_tool, list_tools


class VesperBridgeTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await bridge.close_bridge()

    async def asyncTearDown(self):
        await bridge.close_bridge()

    def mock_transport(self, handler):
        bridge._CLIENT = httpx.AsyncClient(transport=httpx.MockTransport(handler), trust_env=False)

    def test_url_restricts_to_loopback(self):
        with patch.dict(os.environ, {"AURORA_VESPER_MCP_URL": "http://evil.example/api/mcp"}):
            with self.assertRaises(ValueError):
                bridge._settings()
        with patch.dict(os.environ, {"AURORA_VESPER_MCP_URL": "http://127.0.0.1:7780/api/mcp"}):
            self.assertEqual(bridge._settings()[0], bridge.DEFAULT_URL)

    def test_only_owned_tools(self):
        for name in ("notes.list", "notes.append", "productivity.tasks_list", "terminal.send"):
            self.assertTrue(bridge._allowed(name), name)
        for name in ("browser.read", "aurora.agent.spawn", "pi.bash", "youtube.capture", "mcp.foo"):
            self.assertFalse(bridge._allowed(name), name)

    def test_owner_mode_hides_legacy_notes_without_fallback(self):
        self.assertIsNone(get_tool("aurora_notes_list"))
        self.assertNotIn("aurora_notes_list", [t["name"] for t in list_tools()])
        self.assertIsNotNone(get_tool("vesper_scratchpad_list"))
        with patch.dict(os.environ, {"AURORA_VESPER_OWNER_MODE": "1"}):
            self.assertIsNone(get_tool("aurora_notes_list"))
            self.assertIsNotNone(get_tool("vesper_scratchpad_list"))

    async def test_bearer_and_mcp_frame(self):
        def respond(req):
            self.assertEqual(req.headers["Authorization"], "Bearer example-secret")
            body = json.loads(req.content)
            self.assertEqual(body["method"], "tools/list")
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": body["id"], "result": {"tools": []}})
        self.mock_transport(respond)
        with patch.dict(os.environ, {"AURORA_VESPER_MCP_TOKEN": "example-secret"}):
            self.assertEqual((await bridge._rpc("tools/list", {}))["tools"], [])

    async def test_catalog_single_flight_and_config_invalidation(self):
        counts = {"tools/list": 0, "tools/call": 0}
        ids = set()
        async def respond(req):
            body = json.loads(req.content)
            self.assertNotIn(body["id"], ids)
            ids.add(body["id"])
            counts[body["method"]] += 1
            await asyncio.sleep(.001)
            value = {"tools": [{"name": "notes.list"}]} if body["method"] == "tools/list" else {"content": []}
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": body["id"], "result": value})
        self.mock_transport(respond)
        with patch.dict(os.environ, {"AURORA_VESPER_MCP_TOKEN": "first"}):
            results = await asyncio.gather(*(bridge.bridge_call({"tool": "notes.list"}, {}) for _ in range(20)))
            self.assertTrue(all(result["ok"] for result in results))
            self.assertEqual(counts, {"tools/list": 1, "tools/call": 20})
            os.environ["AURORA_VESPER_MCP_TOKEN"] = "rotated"
            await bridge.bridge_call({"tool": "notes.list"}, {})
            self.assertEqual(counts["tools/list"], 2)
            bridge.invalidate_catalog()
            await bridge.bridge_call({"tool": "notes.list"}, {})
            self.assertEqual(counts["tools/list"], 3)

    async def test_connection_failure_opens_short_circuit(self):
        attempts = 0
        def respond(req):
            nonlocal attempts
            attempts += 1
            raise httpx.ConnectError("refused", request=req)
        self.mock_transport(respond)
        with patch.dict(os.environ, {"AURORA_VESPER_MCP_TOKEN": "test"}):
            for _ in range(3):
                with self.assertRaisesRegex(RuntimeError, "unavailable"):
                    await bridge._rpc("tools/list", {})
        self.assertEqual(attempts, 1)

    async def test_mismatched_id_size_and_redirect_rejected(self):
        with patch.dict(os.environ, {"AURORA_VESPER_MCP_TOKEN": "test"}):
            for response, error in [
                (httpx.Response(200, json={"jsonrpc":"2.0", "id":-1, "result":{}}), "mismatched"),
                (httpx.Response(200, headers={"Content-Length": str(bridge.MAX_BYTES + 1)}), "size limit"),
                (httpx.Response(302, headers={"Location":"http://remote.example"}), "HTTP 302"),
            ]:
                await bridge.close_bridge()
                self.mock_transport(lambda req: response)
                with self.assertRaisesRegex((ValueError, RuntimeError), error):
                    await bridge._rpc("tools/list", {})

    async def test_cancellation_releases_request_without_thread(self):
        entered, released = asyncio.Event(), asyncio.Event()
        async def respond(req):
            entered.set()
            try:
                await asyncio.sleep(20)
            finally:
                released.set()
        self.mock_transport(respond)
        with patch.dict(os.environ, {"AURORA_VESPER_MCP_TOKEN": "test"}):
            task = asyncio.create_task(bridge._rpc("tools/list", {}))
            await entered.wait()
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
        self.assertTrue(released.is_set())

    async def test_uncertain_write_never_retried(self):
        calls = 0
        def respond(req):
            nonlocal calls
            calls += 1
            raise httpx.ReadTimeout("response lost", request=req)
        self.mock_transport(respond)
        with patch.dict(os.environ, {"AURORA_VESPER_MCP_TOKEN": "test"}):
            with self.assertRaisesRegex(RuntimeError, "outcome may be unknown"):
                await bridge._rpc("tools/call", {"name": "notes.append"})
        self.assertEqual(calls, 1)

    async def test_absent_token_cannot_call(self):
        with patch.dict(os.environ, {"AURORA_VESPER_MCP_TOKEN": ""}):
            with self.assertRaisesRegex(ValueError, "disabled"):
                await bridge._rpc("tools/list", {})

    async def test_no_unauthorized_relay(self):
        with self.assertRaisesRegex(ValueError, "not delegated"):
            await bridge.bridge_call({"tool": "browser.read"}, {})

    async def test_real_catalog_required_and_error_propagated(self):
        async def fake_rpc(method, params):
            if method == "tools/list":
                return {"tools": [{"name": "notes.list"}]}
            return {"isError": True, "content": [{"type": "text", "text": "Denied"}]}
        with patch.object(bridge, "_rpc", fake_rpc):
            result = await bridge.bridge_call({"tool": "notes.list"}, {})
            self.assertFalse(result["ok"])
            self.assertEqual(result["owner"], "vesper")
            with self.assertRaisesRegex(ValueError, "absent"):
                await bridge.bridge_call({"tool": "notes.append"}, {})


if __name__ == "__main__":
    unittest.main()

import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

from starlette.testclient import TestClient
from mcp import types
import server_mcp as gateway


def rpc(method, params=None):
    return {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}


class ProfileTransportTests(unittest.TestCase):
    def setUp(self):
        gateway.stateful_manager = gateway.StreamableHTTPSessionManager(
            app=gateway.lowlevel_server, json_response=True, stateless=False,
            security_settings=gateway.security_settings)
        gateway.stateless_manager = gateway.StreamableHTTPSessionManager(
            app=gateway.lowlevel_server, json_response=True, stateless=True,
            security_settings=gateway.security_settings)
        gateway.profile_managers = {name: gateway._make_profile_manager(profile)
                                    for name, profile in gateway.PROFILES.items()}
        self.env = patch.dict(os.environ, {"MCP_GATEWAY_BEARER_TOKEN": "owner"})
        self.env.start()
        self.call = patch.object(gateway, "_aurora_rpc", new_callable=AsyncMock,
                                 return_value={"content": [{"type": "text", "text": "ok"}]})
        self.mock_call = self.call.start()
        tools = [types.Tool(name=n, inputSchema={"type": "object", "properties": {}})
                 for n in ("read", "bash", "aurora_web_search")]
        catalog = gateway.Catalog(tools, {"read": "read", "bash": "bash",
                                  "aurora_web_search": "aurora.web.search"}, {}, [], [])
        self.current = patch.object(gateway, "_current_catalog", new_callable=AsyncMock,
                                    return_value=("test-token", catalog))
        self.current.start()
        self.client = TestClient(gateway.app, headers={"Authorization": "Bearer owner"})
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.call.stop()
        self.current.stop()
        self.env.stop()

    def test_profile_list_call_and_cross_scope(self):
        response = self.client.post("/profiles/coder/mcp", json=rpc("tools/list"))
        self.assertEqual(response.status_code, 200)
        self.assertEqual([t["name"] for t in response.json()["result"]["tools"]], ["read", "bash"])
        response = self.client.post("/profiles/coder/mcp", json=rpc("tools/call", {"name": "aurora_web_search", "arguments": {}}))
        self.assertTrue(response.json()["result"]["isError"])
        self.mock_call.assert_not_awaited()
        response = self.client.post("/profiles/coder/mcp", json=rpc("tools/call", {"name": "read", "arguments": {}}))
        self.assertFalse(response.json()["result"].get("isError", False))
        self.mock_call.assert_awaited_once()
        research = self.client.post("/profiles/research/mcp", json=rpc("tools/list"))
        self.assertEqual([t["name"] for t in research.json()["result"]["tools"]], ["aurora_web_search"])

    def test_profile_blocks_sessions_sse_and_unknown(self):
        self.assertEqual(self.client.get("/profiles/coder/mcp", headers={"Accept": "text/event-stream"}).status_code, 405)
        self.assertEqual(self.client.post("/profiles/coder/mcp", headers={"Mcp-Session-Id": "other-profile"}, json=rpc("tools/list")).status_code, 400)
        self.assertEqual(self.client.post("/profiles/coder/mcp?session_id=other-profile", json=rpc("tools/list")).status_code, 400)
        self.assertEqual(self.client.post("/profiles/unknown/mcp", json=rpc("tools/list")).status_code, 404)
        self.assertEqual(self.client.post("/mcp?profile=unknown", json=rpc("tools/list")).status_code, 404)
        self.assertEqual(self.client.post("/mcp?profile=", json=rpc("tools/list")).status_code, 400)
        self.assertEqual(self.client.post("/mcp?profile=coder&profile=full", json=rpc("tools/list")).status_code, 400)

    def test_profile_does_not_expose_resources_or_prompts(self):
        for method in ("resources/list", "resources/read", "prompts/list", "prompts/get"):
            response = self.client.post("/profiles/coder/mcp", json=rpc(method))
            self.assertNotIn("result", response.json())
        self.mock_call.assert_not_awaited()

    def test_rest_profile_filter_is_enforced(self):
        spec = self.client.get("/profiles/coder/openapi.json").json()
        self.assertIn("/profiles/coder/api/v1/tools/call", spec["paths"])
        url = "/profiles/coder/api/v1/tools/call"
        response = self.client.post(url, json={"name": "aurora_web_search", "arguments": {}})
        self.assertEqual(response.status_code, 400)
        self.mock_call.assert_not_awaited()
        self.assertEqual(self.client.get("/openapi.json?profile=coder").status_code, 404)


if __name__ == "__main__":
    unittest.main()

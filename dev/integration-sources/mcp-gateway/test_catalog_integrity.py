"""Catalog snapshots, authorization and rotation must share one identity."""
import concurrent.futures
import threading
import unittest
from unittest.mock import AsyncMock, patch

from mcp import types
import server_mcp as gateway


class CatalogTests(unittest.TestCase):
    def setUp(self):
        with gateway._CATALOG_LOCK:
            gateway._CATALOGS.clear()

    def test_collision_and_removed_tools_are_not_routable(self):
        results = iter([
            {"tools": [{"name": "aurora.web.search"}, {"name": "aurora_web_search"},
                       {"name": "unique.tool"}]}, {"resources": []}, {"prompts": []},
            {"tools": [{"name": "new.tool"}]}, {"resources": []}, {"prompts": []},
        ])
        with patch.object(gateway, "_aurora_rpc_sync", side_effect=lambda *a, **k: next(results)):
            first = gateway._refresh_catalog_sync("a")
            second = gateway._refresh_catalog_sync("a")
        self.assertEqual([tool.name for tool in first.tools], ["unique_tool"])
        self.assertNotIn("aurora_web_search", first.aliases)
        self.assertEqual(first.aliases["unique_tool"], "unique.tool")
        self.assertEqual([tool.name for tool in second.tools], ["new_tool"])
        self.assertNotIn("unique_tool", second.aliases)

    def test_each_identity_gets_its_own_atomic_snapshot(self):
        seen = []
        def upstream(method, *, timeout, token):
            seen.append((method, token))
            if method == "tools/list":
                return {"tools": [{"name": f"tool.{token}"}]}
            if method == "resources/list":
                return {"resources": [{"uri": f"file:///{token}", "name": token}]}
            return {"prompts": [{"name": f"prompt-{token}"}]}
        with patch.object(gateway, "_aurora_rpc_sync", side_effect=upstream), \
             patch.object(gateway, "_get_aurora_token", side_effect=["a", "b", "a"]):
            a, b, again = [gateway._current_catalog_sync() for _ in range(3)]
        self.assertEqual([a[1].tools[0].name, b[1].tools[0].name], ["tool_a", "tool_b"])
        self.assertEqual([str(a[1].resources[0].uri), b[1].prompts[0].name], ["file:///a", "prompt-b"])
        self.assertIs(a[1], again[1])
        self.assertEqual(seen, [(m, t) for t in ("a", "b") for m in
                                ("tools/list", "resources/list", "prompts/list")])
        self.assertNotIn(b"a", gateway._CATALOGS)

    def test_failed_refresh_never_returns_another_or_partial_snapshot(self):
        empty = gateway.Catalog([], {}, {}, [], [])
        with patch.object(gateway, "_refresh_catalog_sync", side_effect=[empty, RuntimeError("secret")]):
            gateway._catalog_for_token_sync("a")
            with self.assertRaises(RuntimeError):
                gateway._catalog_for_token_sync("b")
        self.assertNotIn(gateway._session_key("b"), gateway._CATALOGS)

    def test_older_concurrent_refresh_cannot_replace_newer_snapshot(self):
        entered, release = threading.Event(), threading.Event()
        old = gateway.Catalog([], {"old": "old"}, {}, [], [])
        new = gateway.Catalog([], {"new": "new"}, {}, [], [])
        def refresh(token):
            if threading.current_thread().name.startswith("older"):
                entered.set()
                self.assertTrue(release.wait(5))
                return old
            return new
        with patch.object(gateway, "_refresh_catalog_sync", side_effect=refresh), \
             concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix="older") as pool:
            future = pool.submit(gateway._catalog_for_token_sync, "a")
            self.assertTrue(entered.wait(5))
            self.assertIs(gateway._catalog_for_token_sync("a"), new)
            release.set()
            self.assertIs(future.result(timeout=5), new)
        self.assertIs(gateway._catalog_for_token_sync("a"), new)


class CatalogDispatchTests(unittest.IsolatedAsyncioTestCase):
    async def test_dispatch_uses_identity_that_provided_catalog(self):
        catalog = gateway.Catalog([types.Tool(name="read", inputSchema={"type": "object"})],
                                  {"read": "read"}, {}, [], [])
        with patch.object(gateway, "_current_catalog", new_callable=AsyncMock,
                          return_value=("identity-a", catalog)), \
             patch.object(gateway, "_aurora_rpc", new_callable=AsyncMock,
                          return_value={"content": []}) as upstream:
            result = await gateway.handle_call_tool(None, types.CallToolRequestParams(name="read", arguments={}))
            self.assertFalse(result.is_error)
            self.assertEqual(upstream.await_args.kwargs["token"], "identity-a")
            result = await gateway.handle_call_tool(None, types.CallToolRequestParams(name="other", arguments={}))
            self.assertTrue(result.is_error)
            self.assertEqual(upstream.await_count, 1)


if __name__ == "__main__":
    unittest.main()

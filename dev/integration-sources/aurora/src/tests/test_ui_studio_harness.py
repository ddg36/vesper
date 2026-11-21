import json
import unittest
from unittest.mock import AsyncMock, patch

from tools import ui_studio as studio
from tests.test_ui_studio import FakeClient, FakeResponse


class HarnessTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.source = "function Icon() {\r\n  return 'old';\r\n}\r\n"
        source = self.source

        class Client(FakeClient):
            requests = []

            async def request(self, method, url, json=None):
                self.requests.append((method, url, json))
                return FakeResponse({"js": source, "css": ".icon{}", "ok": True} if method == "GET"
                                    else {"ok": True, "updatedAt": 5})

        self.client = Client

    async def test_edit_normalizes_crlf_and_returns_numbered_result_with_validation(self):
        with patch.object(studio.httpx, "AsyncClient", self.client), patch.object(studio, "emitir", AsyncMock(return_value=1)):
            result = await studio.ui_studio({"action": "edit", "kind": "component", "slug": "demo", "field": "js",
                "old_text": "function Icon() {\n  return 'old';", "new_text": "function Icon() {\n  return 'new';"}, {})
        self.assertTrue(result["ok"])
        self.assertTrue(result["validated"])
        self.assertIn("2:   return 'new';", result["text"])
        self.assertEqual(self.client.requests[1][2]["js"], self.source.replace("'old'", "'new'"))
        self.assertNotIn("js", result)
        self.assertEqual([r[0] for r in self.client.requests], ["GET", "POST"])

    async def test_failed_edit_returns_actual_context_without_write(self):
        with patch.object(studio.httpx, "AsyncClient", self.client):
            result = await studio.ui_studio({"action": "edit", "kind": "component", "slug": "demo", "field": "js",
                "old_text": "return 'obsolete';", "new_text": "return 'new';"}, {})
        self.assertFalse(result["ok"])
        self.assertIn("/labs/components/demo", result["error"])
        self.assertIn("2:   return 'old';", result["error"])
        self.assertEqual(len(self.client.requests), 1)

    async def test_paged_read_never_reintroduces_full_source_in_structured_fields(self):
        with patch.object(studio.httpx, "AsyncClient", self.client):
            result = await studio.ui_studio({"action": "read", "kind": "component", "slug": "demo", "offset": 5,
                                           "limit": 8, "include_source": True}, {})
        self.assertEqual(result["js"], self.source[5:13])
        self.assertNotIn(self.source, json.dumps(result))

    async def test_default_status_never_fetches_full_artifact(self):
        state = {"ok": True, "result": {"live": {"main": {"active": True, "kind": "component", "componentSlug": "demo"}}}}
        with patch.object(studio, "view_invoke", AsyncMock(return_value=state)), patch.object(
                studio.httpx, "AsyncClient", side_effect=AssertionError("status must not fetch code by default")):
            result = await studio.ui_studio({"action": "status"}, {})
        self.assertTrue(result["ok"])
        self.assertIn("demo", result["text"])


if __name__ == "__main__":
    unittest.main()

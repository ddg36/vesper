import unittest
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

from starlette.applications import Starlette
from starlette.routing import Route
from starlette.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gateway_rest import make_rest_endpoints


class RestContextTests(unittest.TestCase):
    def test_tool_call_retains_request_context(self):
        tool = SimpleNamespace(name="read", description="", input_schema={"type": "object"})
        seen = []

        async def get_tools(request):
            seen.append(request)
            return [tool]

        def resolve_name(request, name, tools):
            seen.append(request)
            return "upstream.read"

        call_tool = AsyncMock(return_value={"content": []})
        _, call = make_rest_endpoints(get_tools, resolve_name, call_tool)
        app = Starlette(routes=[Route("/call", call, methods=["POST"])])
        with TestClient(app) as client:
            response = client.post("/call", json={"name": "read", "arguments": {"path": "a"}})

        self.assertEqual(response.status_code, 200)
        request, name, arguments = call_tool.await_args.args
        self.assertTrue(all(item is request for item in seen))
        self.assertEqual((name, arguments), ("upstream.read", {"path": "a"}))


if __name__ == "__main__":
    unittest.main()

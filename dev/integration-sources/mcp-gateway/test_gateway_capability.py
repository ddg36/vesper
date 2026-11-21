"""The local challenge proves possession without disclosing the bearer."""
import hashlib
import hmac
import os
import unittest
from unittest.mock import patch

from starlette.testclient import TestClient
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.routing import Route
import server_mcp as gateway


class CapabilityTests(unittest.TestCase):
    def test_challenge_is_local_and_bound_to_nonce_and_secret(self):
        nonce = "ab" * 32
        app = Starlette(routes=[Route("/_internal/pairing-capability", gateway.pairing_capability)],
                        middleware=[Middleware(gateway.GatewayBearerGate)])
        with patch.dict(os.environ, {"MCP_GATEWAY_BEARER_TOKEN": "test-only-secret"}), \
                TestClient(app, client=("127.0.0.1", 50000)) as client:
            # Avoid startup catalog dependence: the challenge has no bearer.
            response = client.get("/_internal/pairing-capability", params={"nonce": nonce})
            proof = hmac.new(b"test-only-secret", b"vesper.gateway.pairing.v1\0" + nonce.encode(), hashlib.sha256).hexdigest()
            self.assertEqual(response.json(), {"version": 1, "proof": proof})
            self.assertEqual(response.headers["cache-control"], "no-store")
            self.assertEqual(client.get("/_internal/pairing-capability", params={"nonce": "x"}).status_code, 400)
            self.assertEqual(client.get("/_internal/pairing-capability", params={"nonce": nonce},
                                        headers={"x-forwarded-for": "1.2.3.4"}).status_code, 403)
            with patch.dict(os.environ, {"MCP_GATEWAY_BEARER_TOKEN": ""}):
                self.assertEqual(client.get("/_internal/pairing-capability", params={"nonce": nonce}).status_code, 503)

        with TestClient(app, client=("192.0.2.4", 50000)) as remote:
            self.assertEqual(remote.get("/_internal/pairing-capability", params={"nonce": nonce}).status_code, 403)


if __name__ == "__main__":
    unittest.main()

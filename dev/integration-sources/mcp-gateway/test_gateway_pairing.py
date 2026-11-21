import concurrent.futures
import os
import unittest
from unittest.mock import patch

from starlette.applications import Starlette
from starlette.testclient import TestClient

from gateway_pairing import CODE_TTL, TOKEN_TTL, PairingStore, pairing_routes


class PairingTests(unittest.TestCase):
    def test_single_use_even_when_claimed_concurrently(self):
        store = PairingStore()
        code = store.issue("read")
        with concurrent.futures.ThreadPoolExecutor(max_workers=16) as executor:
            results = list(executor.map(store.redeem, [code] * 32))
        issued = [x for x in results if x is not None]
        self.assertEqual(len(issued), 1)
        token, credential = issued[0]
        self.assertEqual(credential.scope, "read")
        self.assertEqual(store.resolve(token), credential)
        self.assertTrue(store.revoke(credential.id))
        self.assertIsNone(store.resolve(token))

    def test_expiry_and_restart(self):
        now = [100.0]
        store = PairingStore(clock=lambda: now[0])
        code = store.issue("full")
        now[0] += CODE_TTL
        self.assertIsNone(store.redeem(code))
        token, _ = store.redeem(store.issue("read"))
        self.assertIsNone(PairingStore().resolve(token))
        now[0] += TOKEN_TTL
        self.assertIsNone(store.resolve(token))

    def test_code_is_bound_to_identity_and_consumed_on_mismatch(self):
        store = PairingStore()
        code = store.issue("full", b"identity-a")
        self.assertIsNone(store.redeem(code, b"identity-b"))
        self.assertIsNone(store.redeem(code, b"identity-a"))
        token, credential = store.redeem(store.issue("read", b"identity-a"), b"identity-a")
        self.assertEqual(store.resolve(token).identity, b"identity-a")
        self.assertEqual(credential.identity, b"identity-a")

    @patch.dict(os.environ, {"MCP_GATEWAY_BEARER_TOKEN": "admin-secret"})
    def test_identity_required_for_issuance_and_redemption(self):
        identity = [None]

        async def current_identity():
            return identity[0]

        store = PairingStore()
        client = TestClient(Starlette(routes=pairing_routes(
            store, scopes_enforced=True, identity_provider=current_identity)))
        headers = {"Authorization": "Bearer admin-secret"}
        self.assertEqual(client.post("/api/v1/pairings", json={"scope": "read"}, headers=headers).status_code, 503)
        identity[0] = b"identity-a"
        code = client.post("/api/v1/pairings", json={"scope": "read"}, headers=headers).json()["code"]
        identity[0] = None
        self.assertEqual(client.post("/api/v1/pairings/redeem", json={"code": code}).status_code, 503)
        identity[0] = b"identity-b"
        self.assertEqual(client.post("/api/v1/pairings/redeem", json={"code": code}).status_code, 400)
        identity[0] = b"identity-a"
        self.assertEqual(client.post("/api/v1/pairings/redeem", json={"code": code}).status_code, 400)

    @patch.dict(os.environ, {"MCP_GATEWAY_BEARER_TOKEN": "admin-secret"})
    def test_routes_fail_closed_until_scope_enforcement_enabled(self):
        store = PairingStore()
        client = TestClient(Starlette(routes=pairing_routes(store)))
        headers = {"Authorization": "Bearer admin-secret"}
        self.assertEqual(client.post("/api/v1/pairings", json={"scope": "read"}).status_code, 401)
        self.assertEqual(client.post("/api/v1/pairings", json={"scope": "read"}, headers=headers).status_code, 503)
        self.assertEqual(client.post("/api/v1/pairings/redeem", json={"code": "x"}).status_code, 503)
        no_identity = TestClient(Starlette(routes=pairing_routes(store, scopes_enforced=True)))
        self.assertEqual(no_identity.post("/api/v1/pairings", json={"scope": "read"}, headers=headers).status_code, 503)
        self.assertEqual(no_identity.post("/api/v1/pairings/redeem", json={"code": "x"}).status_code, 503)

    @patch.dict(os.environ, {"MCP_GATEWAY_BEARER_TOKEN": "admin-secret"})
    def test_route_lifecycle(self):
        store = PairingStore()
        async def current_identity():
            return b"identity-a"
        client = TestClient(Starlette(routes=pairing_routes(
            store, scopes_enforced=True, identity_provider=current_identity)))
        headers = {"Authorization": "Bearer admin-secret"}
        issue = client.post("/api/v1/pairings", json={"scope": "read"}, headers=headers)
        self.assertEqual(issue.status_code, 200)
        self.assertEqual(issue.headers["cache-control"], "no-store")
        code = issue.json()["code"]
        self.assertEqual(client.post("/api/v1/pairings/redeem", data=code).status_code, 415)
        claim = client.post("/api/v1/pairings/redeem", json={"code": code})
        self.assertEqual(claim.status_code, 200)
        self.assertEqual(claim.json()["scope"], "read")
        self.assertEqual(client.get("/api/v1/pairings").status_code, 401)
        self.assertEqual(client.delete("/api/v1/pairings/" + claim.json()["id"]).status_code, 401)
        listing = client.get("/api/v1/pairings", headers=headers)
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(listing.json()["credentials"][0]["id"], claim.json()["id"])
        self.assertNotIn(claim.json()["token"], listing.text)
        self.assertEqual(client.post("/api/v1/pairings/redeem", json={"code": code}).status_code, 400)
        self.assertEqual(client.delete("/api/v1/pairings/" + claim.json()["id"], headers=headers).status_code, 204)
        self.assertIsNone(store.resolve(claim.json()["token"]))
        self.assertEqual(client.get("/api/v1/pairings", headers=headers).json()["credentials"], [])


if __name__ == "__main__":
    unittest.main()

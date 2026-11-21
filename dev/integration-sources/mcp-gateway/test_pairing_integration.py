"""End-to-end gateway authorization with a fake upstream, never the live PC."""
import os
import unittest
from unittest.mock import patch

from mcp import types
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.testclient import TestClient

import server_mcp as gateway
from gateway_pairing import PairingStore, pairing_routes


class PairingIntegrationTests(unittest.TestCase):
    @patch.dict(os.environ, {"MCP_GATEWAY_BEARER_TOKEN": "integration-test-admin"})
    def test_production_wiring_disables_pairing_and_rejects_stored_credentials(self):
        self.assertFalse(gateway.PAIRING_SCOPES_ENFORCED)
        identity = gateway._session_key('upstream-a')
        code = gateway.pairing_store.issue('read', identity)
        credential, _ = gateway.pairing_store.redeem(code, identity)
        # No lifespan is needed: all three requests fail before MCP managers.
        client = TestClient(gateway.app)
        with patch.object(gateway, '_get_aurora_token', return_value='upstream-a'):
            self.assertEqual(client.post('/api/v1/pairings', json={'scope': 'read'},
                                         headers={'Authorization': 'Bearer integration-test-admin'}).status_code, 503)
            self.assertEqual(client.post('/api/v1/pairings/redeem', json={'code': code}).status_code, 503)
            self.assertEqual(client.post('/profiles/read/mcp', json={'jsonrpc': '2.0', 'id': 1, 'method': 'tools/list'},
                                         headers={'Authorization': 'Bearer ' + credential}).status_code, 401)

    @patch.dict(os.environ, {"MCP_GATEWAY_BEARER_TOKEN": "integration-test-admin"})
    def test_redeemed_credential_is_confined_on_every_request(self):
        calls = []

        async def upstream(method, params=None, timeout=120.0, *, token=None):
            calls.append((method, params, token))
            return {"content": [{"type": "text", "text": "ok"}]}

        tools = [types.Tool(name=n, description=n, inputSchema={"type": "object", "properties": {}})
                 for n in ("read", "bash", "aurora_control_user_status")]
        store = PairingStore()
        routes = [r for r in gateway.routes if not r.path.startswith('/api/v1/pairings')]
        routes.extend(pairing_routes(store, scopes_enforced=True, identity_provider=gateway._pairing_identity))
        app = Starlette(routes=routes, middleware=[Middleware(gateway.GatewayBearerGate)], lifespan=gateway.combined_lifespan)
        # MCP session managers are single-use; each test gets its own lifespan.
        profile_managers = {name: gateway._make_profile_manager(profile)
                            for name, profile in gateway.PROFILES.items()}
        def manager(stateless):
            return gateway.StreamableHTTPSessionManager(
                app=gateway.lowlevel_server, json_response=True, stateless=stateless,
                security_settings=gateway.security_settings)
        rpc = lambda method, params=None: {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
        with patch.object(gateway, 'PAIRING_SCOPES_ENFORCED', True), \
             patch.object(gateway, 'pairing_store', store), \
             patch.object(gateway, 'profile_managers', profile_managers), \
             patch.object(gateway, 'stateful_manager', manager(False)), \
             patch.object(gateway, 'stateless_manager', manager(True)), \
             patch.object(gateway, '_get_aurora_token', return_value='upstream-a') as token, \
             patch.object(gateway, '_catalog_for_token_sync', return_value=gateway.Catalog(
                 tools, {'read': 'read', 'bash': 'bash', 'aurora_control_user_status': 'aurora.control.user_status'}, {}, [], [])), \
             patch.object(gateway, '_aurora_rpc', upstream), TestClient(app) as client:
            admin = {'Authorization': 'Bearer integration-test-admin'}
            issued = client.post('/api/v1/pairings', json={'scope': 'read'}, headers=admin)
            self.assertEqual(issued.status_code, 200)
            claim = client.post('/api/v1/pairings/redeem', json={'code': issued.json()['code']})
            self.assertEqual(claim.status_code, 200)
            credential = claim.json()
            headers = {'Authorization': 'Bearer ' + credential['token']}
            listing = client.post('/profiles/read/mcp', json=rpc('tools/list'), headers=headers)
            self.assertEqual(listing.status_code, 200, listing.text)
            self.assertEqual([t['name'] for t in listing.json()['result']['tools']], ['aurora_control_user_status'])
            for name in ('bash', 'read'):
                denied = client.post('/profiles/read/mcp', json=rpc('tools/call', {'name': name, 'arguments': {}}), headers=headers)
                self.assertTrue('error' in denied.json() or denied.json().get('result', {}).get('isError'), denied.text)
            self.assertEqual(calls, [])
            # If the active user changes after gate admission, dispatch must
            # use the exact token checked by the gate, not resolve it again.
            token.side_effect = ['upstream-a', 'upstream-b']
            read = client.post('/profiles/read/mcp', json=rpc('tools/call', {'name': 'aurora_control_user_status', 'arguments': {}}), headers=headers)
            self.assertEqual(read.status_code, 200, read.text)
            self.assertEqual(calls[0][1]['name'], 'aurora.control.user_status')
            self.assertEqual(calls[0][2], 'upstream-a')
            token.side_effect = None
            token.return_value = 'upstream-b'
            self.assertEqual(client.post('/profiles/read/mcp', json=rpc('tools/list'), headers=headers).status_code, 401)
            token.return_value = 'upstream-a'
            for path in ['/mcp', '/mcp?profile=read', '/profiles/full/mcp',
                         '/api/v1/tools/call', '/sse', '/messages', '/api/v1/pairings']:
                self.assertEqual(client.post(path, json=rpc('tools/list'), headers=headers).status_code, 401, path)
            for path in ['/profiles/read/mcp?session_id=anything', '/profiles/read/mcp?profile=full']:
                response = client.post(path, json=rpc('tools/call', {'name': 'bash', 'arguments': {}}), headers=headers)
                self.assertFalse(response.status_code == 200 and not response.json().get('result', {}).get('isError'), path)
            self.assertEqual(client.get('/profiles/read/mcp', headers=headers).status_code, 401)
            resource = client.post('/profiles/read/mcp', json=rpc('resources/read', {'uri': 'file:///secret'}), headers=headers)
            self.assertIn('error', resource.json())
            self.assertEqual(client.delete('/api/v1/pairings/' + credential['id'], headers=admin).status_code, 204)
            self.assertEqual(client.post('/profiles/read/mcp', json=rpc('tools/list'), headers=headers).status_code, 401)


if __name__ == '__main__':
    unittest.main()

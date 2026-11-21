"""The gateway must never retry a tool call against a different Aurora instance."""
import io
import unittest
import urllib.error
from unittest.mock import patch

import server_mcp as gateway


class AuroraRetryTests(unittest.TestCase):
    def test_legacy_retry_stays_on_configured_origin(self):
        seen = []

        class Response:
            def __enter__(self): return self
            def __exit__(self, *args): return False
            def read(self): return b'{"jsonrpc":"2.0","id":1,"result":{"ok":true}}'

        def urlopen(request, **kwargs):
            seen.append(request.full_url)
            if len(seen) < 3:
                raise urllib.error.HTTPError(request.full_url, 404, 'not found', {}, io.BytesIO())
            return Response()

        with patch.object(gateway, 'AURORA_MCP_URL', 'http://127.0.0.1:17779/mcp'), \
             patch.object(gateway, '_get_aurora_token', return_value='test-token'), \
             patch.object(gateway, '_ensure_session_sync', return_value='session'), \
             patch('urllib.request.urlopen', side_effect=urlopen):
            result = gateway._aurora_rpc_sync('tools/list')
        self.assertTrue(result['ok'])
        self.assertEqual(seen, ['http://127.0.0.1:17779/mcp',
                                'http://127.0.0.1:17779/mcp',
                                'http://127.0.0.1:17779/mcp/rpc'])

    def test_server_error_after_retry_does_not_replay_write(self):
        seen = []

        def urlopen(request, **kwargs):
            seen.append(request.full_url)
            status = 404 if len(seen) == 1 else 500
            raise urllib.error.HTTPError(request.full_url, status, 'failure', {}, io.BytesIO())

        with patch.object(gateway, 'AURORA_MCP_URL', 'http://127.0.0.1:17779/mcp'), \
             patch.object(gateway, '_get_aurora_token', return_value='test-token'), \
             patch.object(gateway, '_ensure_session_sync', return_value='session'), \
             patch('urllib.request.urlopen', side_effect=urlopen):
            with self.assertRaises(urllib.error.HTTPError):
                gateway._aurora_rpc_sync('tools/call', {'name': 'write'})
        self.assertEqual(seen, ['http://127.0.0.1:17779/mcp'] * 2)

    def test_expected_user_is_preserved_in_retry_and_refuses_legacy_fallback(self):
        seen = []

        def urlopen(request, **kwargs):
            seen.append((request.full_url, request.get_header('Authorization'),
                         request.get_header('X-aurora-expected-user-id')))
            raise urllib.error.HTTPError(request.full_url, 404, 'not found', {}, io.BytesIO())

        with patch.object(gateway, 'AURORA_MCP_URL', 'http://127.0.0.1:17779/mcp'), \
             patch.object(gateway, '_ensure_session_sync', return_value='session'), \
             patch('urllib.request.urlopen', side_effect=urlopen):
            with self.assertRaises(urllib.error.HTTPError):
                gateway._aurora_rpc_sync('tools/list', token='test-token', expected_user_id=42)
        self.assertEqual([entry[2] for entry in seen], ['42', '42'])
        self.assertEqual([entry[1] for entry in seen], ['Bearer test-token'] * 2)
        self.assertTrue(all(entry[0].endswith('/mcp') for entry in seen))

    def test_principal_rejection_is_not_retried(self):
        attempts = []

        def urlopen(request, **kwargs):
            attempts.append(request.full_url)
            raise urllib.error.HTTPError(request.full_url, 403, 'forbidden', {}, io.BytesIO())

        with patch.object(gateway, '_ensure_session_sync', return_value='session'), \
             patch('urllib.request.urlopen', side_effect=urlopen):
            with self.assertRaises(urllib.error.HTTPError):
                gateway._aurora_rpc_sync('tools/call', token='test-token', expected_user_id=42)
        self.assertEqual(len(attempts), 1)


if __name__ == '__main__':
    unittest.main()

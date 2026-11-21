import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gateway_delegated import DelegatedAuroraClient, DelegationError


HUMAN = "human-test-token"
DELEGATED = "aurora-delegated-" + "a" * 43


class RecordingServer(ThreadingHTTPServer):
    def __init__(self):
        super().__init__(("127.0.0.1", 0), Handler)
        self.received = []
        self.redirect = None
        self.status = 200


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length", "0")))
        self.server.received.append((self.path, self.headers.get("Authorization"),
                                     json.loads(body)))
        if self.server.redirect:
            self.send_response(307)
            self.send_header("Location", self.server.redirect)
            self.end_headers()
            return
        self.send_response(self.server.status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        if self.server.status == 200:
            if self.path == "/mcp/delegations":
                result = {"token": DELEGATED, "scope": "read", "expires_in": 30}
            elif self.path == "/mcp/delegations/revoke":
                result = {"ok": True}
            else:
                result = {"jsonrpc": "2.0", "id": 1, "result": {}}
            self.wfile.write(json.dumps(result).encode())


class DelegatedClientTests(unittest.TestCase):
    def setUp(self):
        self.servers = []

    def tearDown(self):
        for server, thread in self.servers:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def server(self):
        server = RecordingServer()
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.servers.append((server, thread))
        return server, f"http://127.0.0.1:{server.server_port}"

    def test_rejects_non_loopback_ambiguous_and_malformed_origins(self):
        invalid = ["http://localhost:7779", "http://example.com", "http://127.0.0.1.evil",
                   "http://127.1", "http://2130706433", "http://0.0.0.0", "http://[::]",
                   "http://127.0.0.1@evil", "http://user@127.0.0.1", "http://@127.0.0.1",
                   "http://127.0.0.1/path", "http://127.0.0.1/%2e%2e", "http://127.0.0.1?",
                   "http://127.0.0.1#", "http://127.0.0.1:0", "http://127.0.0.1:65536",
                   "http://127.0.0.1:", "http://127.0.0.1\n.evil", "http://[::1%25lo]",
                   "ftp://127.0.0.1", "//127.0.0.1", "http://127.0.0.1\\@evil"]
        for value in invalid:
            with self.subTest(origin=value), self.assertRaises(ValueError):
                DelegatedAuroraClient(value)
        for value in ("http://127.0.0.1", "http://127.4.5.6:80/", "https://[::1]:7779"):
            DelegatedAuroraClient(value)

    def test_issues_calls_and_revokes_with_separate_bearers(self):
        server, origin = self.server()
        client = DelegatedAuroraClient(origin)
        issued = client.issue(HUMAN, ttl_seconds=30)
        self.assertEqual(issued, {"token": DELEGATED, "scope": "read", "expires_in": 30})
        call = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": "aurora.control.user_status", "arguments": {}}}
        client.rpc(DELEGATED, call)
        client.revoke(HUMAN, DELEGATED)
        self.assertEqual(server.received, [
            ("/mcp/delegations", "Bearer " + HUMAN, {"scope": "read", "ttl_seconds": 30}),
            ("/mcp/delegated", "Bearer " + DELEGATED, call),
            ("/mcp/delegations/revoke", "Bearer " + HUMAN, {"token": DELEGATED}),
        ])

    def test_redirect_never_forwards_credentials(self):
        source, origin = self.server()
        target, target_origin = self.server()
        source.redirect = target_origin + "/stolen"
        with self.assertRaises(DelegationError) as error:
            DelegatedAuroraClient(origin).issue(HUMAN)
        self.assertEqual(target.received, [])
        self.assertNotIn(HUMAN, str(error.exception))
        self.assertEqual([r[0] for r in source.received], ["/mcp/delegations"])

    def test_old_server_404_has_no_legacy_fallback(self):
        server, origin = self.server()
        server.status = 404
        with self.assertRaises(DelegationError) as error:
            DelegatedAuroraClient(origin).rpc(DELEGATED, {"jsonrpc": "2.0", "id": 1, "method": "ping"})
        self.assertEqual([r[0] for r in server.received], ["/mcp/delegated"])
        self.assertNotIn(DELEGATED, str(error.exception))
        self.assertNotIn(origin, str(error.exception))

    def test_only_read_operations_and_valid_token_are_sent(self):
        server, origin = self.server()
        client = DelegatedAuroraClient(origin)
        for message in ({"method": "resources/read"}, {"method": "prompts/get"},
                        {"method": "tools/call", "params": {"name": "bash"}}):
            with self.assertRaises(ValueError):
                client.rpc(DELEGATED, message)
        with self.assertRaises(ValueError):
            client.rpc("token\r\nX-Injected: true", {"method": "ping"})
        with self.assertRaises(ValueError):
            client.rpc(HUMAN, {"method": "ping"})
        with self.assertRaises(ValueError):
            client.revoke(HUMAN, HUMAN)
        self.assertEqual(server.received, [])

    def test_finite_timeout_and_proxy_disabled(self):
        for timeout in (0, -1, 61, float("inf"), float("nan"), True):
            with self.assertRaises(ValueError):
                DelegatedAuroraClient("http://127.0.0.1", timeout=timeout)
        server, origin = self.server()
        with patch.dict("os.environ", {"http_proxy": "http://127.0.0.1:1", "no_proxy": ""}):
            DelegatedAuroraClient(origin).issue(HUMAN)
        self.assertEqual(len(server.received), 1)


if __name__ == "__main__":
    unittest.main()

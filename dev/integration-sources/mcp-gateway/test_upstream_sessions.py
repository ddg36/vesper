"""Upstream sessions are bound to the credential captured for each call."""
import concurrent.futures
import io
import json
import threading
import time
import unittest
import urllib.error
from unittest.mock import Mock, patch

import server_mcp as gateway


class Response:
    def __init__(self, payload=None, session=None):
        self.headers = {"mcp-session-id": session} if session else {}
        self.payload = payload if payload is not None else {"result": {"ok": True}}

    def __enter__(self): return self
    def __exit__(self, *args): return False
    def close(self): pass
    def read(self): return json.dumps(self.payload).encode()


def unpack(request):
    body = json.loads(request.data)
    auth = request.get_header("Authorization")
    sid = request.get_header("Mcp-session-id")
    return body["method"], auth, sid


class UpstreamSessionTests(unittest.TestCase):
    def setUp(self):
        with gateway._AURORA_SESSION_LOCK:
            gateway._AURORA_SESSIONS.clear()
            gateway._AURORA_SESSION_FLIGHTS.clear()

    def tearDown(self):
        with gateway._AURORA_SESSION_LOCK:
            gateway._AURORA_SESSIONS.clear()
            gateway._AURORA_SESSION_FLIGHTS.clear()

    def test_rotation_binds_initialize_notification_and_call_to_one_token(self):
        seen = []

        def urlopen(request, **kwargs):
            method, auth, sid = unpack(request)
            seen.append((method, auth, sid))
            if method == "initialize":
                return Response(session="sid-" + auth[-1])
            return Response()

        with patch.object(gateway, "_get_aurora_token", side_effect=["token-A", "token-B", "token-A"]) as token, \
                patch("urllib.request.urlopen", side_effect=urlopen):
            for _ in range(3):
                self.assertEqual(gateway._aurora_rpc_sync("tools/list"), {"ok": True})
        self.assertEqual(token.call_count, 3)
        calls = [(auth, sid) for method, auth, sid in seen if method == "tools/list"]
        self.assertEqual(calls, [("Bearer token-A", "sid-A"), ("Bearer token-B", "sid-B"),
                                 ("Bearer token-A", "sid-A")])
        for method, auth, sid in seen:
            if method == "notifications/initialized":
                self.assertEqual(sid, "sid-" + auth[-1])
        self.assertNotIn(b"token-A", gateway._AURORA_SESSIONS)

    def test_expected_user_is_sent_on_every_request_and_separates_sessions(self):
        seen = []

        def urlopen(request, **kwargs):
            method, auth, sid = unpack(request)
            expected = request.get_header("X-aurora-expected-user-id")
            seen.append((method, auth, sid, expected))
            if method == "initialize":
                return Response(session="sid-" + (expected or "none"))
            return Response()

        with patch("urllib.request.urlopen", side_effect=urlopen):
            gateway._aurora_rpc_sync("tools/list", token="token-A", expected_user_id=7)
            gateway._aurora_rpc_sync("tools/list", token="token-A", expected_user_id=8)
            gateway._aurora_rpc_sync("tools/list", token="token-A")
            gateway._aurora_rpc_sync("tools/list", token="token-A", expected_user_id=7)

        calls = [(sid, expected) for method, _, sid, expected in seen if method == "tools/list"]
        self.assertEqual(calls, [("sid-7", "7"), ("sid-8", "8"), ("sid-none", None), ("sid-7", "7")])
        for method, auth, sid, expected in seen:
            self.assertEqual(auth, "Bearer token-A")
            if method == "notifications/initialized":
                self.assertEqual(sid, "sid-" + (expected or "none"))

    def test_invalid_expected_users_never_reach_upstream(self):
        with patch("urllib.request.urlopen") as urlopen:
            for value in (0, -1, True, "7", 1.0):
                with self.subTest(value=value), self.assertRaises(ValueError):
                    gateway._aurora_rpc_sync("tools/list", token="token-A", expected_user_id=value)
            urlopen.assert_not_called()

    def test_concurrent_same_token_initializes_once(self):
        lock = threading.Lock()
        starts = 0
        ready = threading.Barrier(10)

        def urlopen(request, **kwargs):
            nonlocal starts
            method, auth, sid = unpack(request)
            if method == "initialize":
                with lock: starts += 1
                time.sleep(0.1)
                return Response(session="shared")
            if method == "tools/list":
                self.assertEqual((auth, sid), ("Bearer token-A", "shared"))
            return Response()

        def call(_):
            ready.wait(timeout=5)
            return gateway._aurora_rpc_sync("tools/list")

        with patch.object(gateway, "_get_aurora_token", return_value="token-A"), \
                patch("urllib.request.urlopen", side_effect=urlopen), \
                concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
            results = list(pool.map(call, range(10)))
        self.assertEqual(starts, 1)
        self.assertEqual(results, [{"ok": True}] * 10)

    def test_separate_identities_initialize_without_blocking_each_other(self):
        both = threading.Barrier(2)

        def urlopen(request, **kwargs):
            method, auth, sid = unpack(request)
            if method == "initialize":
                both.wait(timeout=5)
                return Response(session="sid-" + auth[-1])
            return Response()

        with patch("urllib.request.urlopen", side_effect=urlopen), \
                concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(gateway._ensure_session_sync, ["token-A", "token-B"]))
        self.assertEqual(results, ["sid-A", "sid-B"])

    def test_waiter_timeout_is_bounded_without_reusing_another_identity(self):
        flight = gateway._SessionFlight()
        flight.done = Mock()
        flight.done.wait.return_value = False
        key = gateway._session_key("token-A")
        gateway._AURORA_SESSION_FLIGHTS[key] = flight
        with patch("urllib.request.urlopen") as urlopen:
            self.assertIsNone(gateway._ensure_session_sync("token-A"))
        flight.done.wait.assert_called_once_with(timeout=16.0)
        urlopen.assert_not_called()

    def test_late_404_does_not_discard_another_threads_new_session(self):
        key = gateway._session_key("token-A")
        gateway._AURORA_SESSIONS[key] = "stale"
        both = threading.Barrier(2)
        renewed = threading.Event()
        lock = threading.Lock()
        stale_count = 0
        starts = 0

        def urlopen(request, **kwargs):
            nonlocal stale_count, starts
            method, auth, sid = unpack(request)
            self.assertEqual(auth, "Bearer token-A")
            if method == "initialize":
                with lock: starts += 1
                return Response(session="fresh")
            if method == "tools/list" and sid == "stale":
                with lock:
                    stale_count += 1
                    order = stale_count
                both.wait(timeout=5)
                if order == 2:
                    self.assertTrue(renewed.wait(timeout=5))
                raise urllib.error.HTTPError(request.full_url, 404, "expired", {}, io.BytesIO())
            if method == "tools/list":
                self.assertEqual(sid, "fresh")
                renewed.set()
            return Response()

        with patch.object(gateway, "_get_aurora_token", return_value="token-A"), \
                patch("urllib.request.urlopen", side_effect=urlopen), \
                concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: gateway._aurora_rpc_sync("tools/list"), range(2)))
        self.assertEqual(results, [{"ok": True}] * 2)
        self.assertEqual(starts, 1)
        self.assertEqual(gateway._AURORA_SESSIONS[key], "fresh")

    def test_bounded_cache_and_secret_free_error_log(self):
        def urlopen(request, **kwargs):
            method, auth, _ = unpack(request)
            if method == "initialize":
                return Response(session="session-" + auth)
            return Response()

        with patch("urllib.request.urlopen", side_effect=urlopen):
            for i in range(gateway._AURORA_SESSION_LIMIT + 2):
                self.assertIsNotNone(gateway._ensure_session_sync(f"token-{i}"))
        self.assertEqual(len(gateway._AURORA_SESSIONS), gateway._AURORA_SESSION_LIMIT)
        with patch("urllib.request.urlopen", side_effect=RuntimeError("private-token-must-not-be-logged")), \
                self.assertLogs(gateway.log, level="WARNING") as logs:
            self.assertIsNone(gateway._ensure_session_sync("new-token"))
        self.assertNotIn("private-token-must-not-be-logged", " ".join(logs.output))


if __name__ == "__main__":
    unittest.main()

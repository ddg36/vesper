"""Offline lifecycle regressions; no live browser or process is modified."""
import asyncio
import contextlib
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from bounded_cache import BoundedTTLCache, clear_runtime_caches, retained_size
from browser.cdp_gateway import CdpGateway


class CacheTests(unittest.TestCase):
    def tearDown(self):
        clear_runtime_caches()

    def test_byte_lru_unicode_and_oversize_rejection(self):
        cache = BoundedTTLCache(max_bytes=3000, max_entries=20, ttl=180)
        for index in range(10000):
            cache[str(index)] = "🙂" * 200
            self.assertLessEqual(cache.bytes_used, cache.max_bytes)
        self.assertLess(len(cache), 4)
        self.assertIn("9999", cache)
        old_bytes = cache.bytes_used
        with self.assertRaises(ValueError):
            cache["oversized"] = "🙂" * 10000
        self.assertEqual(cache.bytes_used, old_bytes)
        cache.clear()
        self.assertEqual(cache.bytes_used, 0)

    def test_lru_access_and_absolute_expiry(self):
        now = [0.0]
        cache = BoundedTTLCache(max_bytes=10000, max_entries=2, ttl=5, clock=lambda: now[0])
        cache["a"], cache["b"] = "one", "two"
        self.assertEqual(cache["a"], "one")
        cache["c"] = "three"
        self.assertNotIn("b", cache)
        now[0] = 5
        self.assertNotIn("a", cache)
        self.assertEqual(len(cache), 0)
        self.assertEqual(cache.bytes_used, 0)


class AsyncLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def asyncTearDown(self):
        clear_runtime_caches()

    async def test_active_expiry_and_shutdown_timer(self):
        cache = BoundedTTLCache(max_bytes=10000, max_entries=2, ttl=0.01)
        cache["a"] = "payload"
        timer = cache._timer
        self.assertIsNotNone(timer)
        await asyncio.sleep(0.03)
        # Inspect storage directly: expiry must occur without cache access.
        self.assertFalse(cache._items)
        self.assertIsNone(cache._timer)
        cache["b"] = "payload"
        timer = cache._timer
        clear_runtime_caches()
        self.assertTrue(timer.cancelled())
        self.assertEqual(cache.bytes_used, 0)

    async def test_pending_removed_on_cancel_during_send_and_response(self):
        for block_send in (False, True):
            gateway = CdpGateway()
            sent = asyncio.Event()

            class Socket:
                async def send(self, _payload):
                    sent.set()
                    if block_send:
                        await asyncio.Future()

            gateway._ws = Socket()
            gateway._reader = asyncio.create_task(asyncio.sleep(100))
            task = asyncio.create_task(gateway.request("Runtime.evaluate"))
            await sent.wait()
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
            self.assertEqual(gateway._pending, {})
            gateway._reader.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await gateway._reader

    async def test_concurrent_attach_reuses_session_without_retaining_locks(self):
        gateway = CdpGateway()
        calls = []

        async def request(_method, params):
            calls.append(params["targetId"])
            await asyncio.sleep(0)
            return {"sessionId": "session-" + params["targetId"]}

        gateway.request = request
        results = await asyncio.gather(*(gateway.attach("same") for _ in range(50)))
        self.assertEqual(len(calls), 1)
        self.assertEqual(len({item.session_id for item in results}), 1)
        self.assertEqual(len(gateway._session_locks), 0)
        for index in range(10000):
            target = str(index)
            await gateway.attach(target)
            gateway._track_event({"method": "Target.targetDestroyed", "params": {"targetId": target}})
        gateway._track_event({"method": "Target.targetDestroyed", "params": {"targetId": "same"}})
        self.assertEqual(len(gateway._session_locks), 0)
        self.assertEqual(gateway._sessions, {})
        self.assertEqual(gateway._session_targets, {})

    async def test_reader_failure_closes_socket_and_releases_results(self):
        gateway = CdpGateway()
        released = []
        gateway.add_target_cleanup(released.append)

        class Socket:
            closed = False

            def __aiter__(self):
                return self

            async def __anext__(self):
                raise RuntimeError("fixture disconnected")

            async def close(self):
                self.closed = True

        socket = Socket()
        gateway._ws = socket
        await gateway._read_loop(gateway._generation)
        self.assertTrue(socket.closed)
        self.assertEqual(released, [None])
        self.assertFalse(gateway.connected)

    async def test_result_owner_isolation_target_cleanup_and_debug_bytes(self):
        from tools import cdp, builtin
        from vigilia import debug_capture

        owner = {"instancia": "agent-one", "usuario_id": 1}
        page = cdp._page("x" * 1000, owner, {"max_chars": 500, "target_id": "target"}, label="test")
        self.assertTrue(page["ok"])
        key = next(iter(cdp._CACHE))
        self.assertFalse(cdp._cached({"response_id": key}, {"instancia": "other"})["ok"])
        self.assertTrue(cdp._cached({"response_id": key}, owner)["ok"])
        cdp._release_target("target")
        self.assertEqual(len(cdp._CACHE), 0)
        saved = builtin._store_web_page("web", {"content": "a" * 1000}, {}, owner)
        self.assertTrue(saved["ok"])
        self.assertEqual(builtin._WEB_PAGES["web"][1], builtin._web_page_owner(owner))
        for _ in range(5):
            await debug_capture.append_console(1, [{"text": "x" * 10000} for _ in range(100)])
        retained = await debug_capture.leer_console(1)
        self.assertLessEqual(retained_size(retained), debug_capture._DEBUG_TAB_BYTES)
        await debug_capture.append_console(1, [{"text": "x" * 1000000}])
        self.assertLessEqual(retained_size(await debug_capture.leer_console(1)), debug_capture._DEBUG_TAB_BYTES)
        await debug_capture.limpiar(1)
        self.assertFalse(await debug_capture.hay_buffer(1))


if __name__ == "__main__":
    unittest.main()

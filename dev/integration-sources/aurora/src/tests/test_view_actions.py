import unittest

from tools import view_actions
from tools.view_actions import _target_from_caller


class ViewActionTargetTests(unittest.TestCase):
    def test_vigilia_owner_routes_semantic_view_to_same_browser_window(self):
        target = _target_from_caller({
            "usuario_id": 7,
            "source": "vigilia",
            "owner": {
                "browserInstanceId": "browser-aurora-1",
                "windowId": 42,
                "tabId": 99,
            },
        })
        self.assertEqual(target, {
            "browserInstanceId": "browser-aurora-1",
            "windowId": 42,
        })

    def test_explicit_surface_target_still_wins_over_owner(self):
        target = _target_from_caller({
            "browser_instance_id": "explicit-browser",
            "surface_instance_id": "surface-1",
            "window_id": 7,
            "surface": "sidepanel",
            "owner": {
                "browserInstanceId": "owner-browser",
                "windowId": 8,
            },
        })
        self.assertEqual(target, {
            "browserInstanceId": "explicit-browser",
            "surfaceInstanceId": "surface-1",
            "windowId": 7,
            "surface": "sidepanel",
        })

    def test_mount_false_ignores_unmounted_surface_until_valid_surface_answers(self):
        import asyncio

        async def scenario():
            loop = asyncio.get_running_loop()
            fut = loop.create_future()
            req_id = "req-preview-race"
            view_actions._PENDIENTES[req_id] = (fut, 7, False)
            try:
                ignored = view_actions._record_view_action_answer(7, {
                    "reqId": req_id,
                    "result": {
                        "ok": False,
                        "error": "Vista no montada: ui-studio",
                        "reason": "view_not_mounted",
                    },
                })
                self.assertEqual(ignored, {"ok": True, "ignored": True})
                self.assertFalse(fut.done())

                ignored_legacy = view_actions._record_view_action_answer(7, {
                    "reqId": req_id,
                    "result": {
                        "ok": False,
                        "error": "UI Studio no está montado.",
                    },
                })
                self.assertEqual(ignored_legacy, {"ok": True, "ignored": True})
                self.assertFalse(fut.done())

                accepted = view_actions._record_view_action_answer(7, {
                    "reqId": req_id,
                    "result": {"ok": True, "result": {"dataUrl": "data:image/png;base64,AAAA"}},
                })
                self.assertEqual(accepted, {"ok": True})
                self.assertTrue(fut.done())
                self.assertTrue(fut.result()["ok"])
            finally:
                view_actions._PENDIENTES.pop(req_id, None)

        asyncio.run(scenario())


if __name__ == "__main__":
    unittest.main()

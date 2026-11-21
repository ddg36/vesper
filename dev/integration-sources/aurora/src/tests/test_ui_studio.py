import unittest
from unittest.mock import patch

import tools.ui_studio as studio


class FakeResponse:
    status_code = 200
    headers = {"content-type": "application/json"}

    def __init__(self, payload=None):
        self.payload = payload or {
            "ok": True,
            "slug": "demo",
            "js": "export default function Demo() {}",
            "css": ".demo{}",
            "updatedAt": 123,
        }

    def json(self):
        return self.payload

    @property
    def text(self):
        return ""


class FakeClient:
    requests = []

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def request(self, method, url, json=None):
        type(self).requests.append((method, url, json))
        if not url.endswith("/labs/components/demo"):
            raise AssertionError(f"url inesperada: {url}")
        if method == "GET":
            if json is not None:
                raise AssertionError(f"body inesperado en GET: {json}")
            return FakeResponse()
        if method == "POST":
            if not isinstance(json, dict):
                raise AssertionError("POST sin body")
            return FakeResponse({"ok": True, "updatedAt": 123})
        if method == "DELETE":
            if json is not None:
                raise AssertionError(f"body inesperado en DELETE: {json}")
            return FakeResponse({"ok": True, "slug": "demo", "deleted": True})
        raise AssertionError(f"method inesperado: {method}")


class UIStudioTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        FakeClient.requests = []

    async def test_partial_component_write_preserves_omitted_js(self):
        with patch.object(studio.httpx, "AsyncClient", FakeClient):
            result = await studio.ui_studio(
                {"action": "write", "kind": "component", "slug": "demo", "css": ".demo{display:grid}", "include_source": True},
                {"usuario_id": 7},
            )

        self.assertTrue(result["ok"])
        self.assertEqual(result["js"], "export default function Demo() {}")
        self.assertEqual(result["css"], ".demo{display:grid}")
        self.assertEqual([item[0] for item in FakeClient.requests], ["GET", "POST"])
        self.assertEqual(FakeClient.requests[1][2], {
            "js": "export default function Demo() {}",
            "css": ".demo{display:grid}",
        })

    async def test_partial_write_preserves_responsive_layout_recipe(self):
        class LayoutClient(FakeClient):
            requests = []

            async def request(self, method, url, json=None):
                type(self).requests.append((method, url, json))
                if method == "GET":
                    return FakeResponse({
                        "ok": True, "js": "function Component() {}", "css": ".old{}",
                        "layoutOverrides": {"Button:1": {"mobile": {"xPct": 10, "yPct": 2}}},
                        "layoutMode": "snap", "layerOrder": ["Button:1"], "componentMap": [],
                    })
                return FakeResponse({"ok": True, "updatedAt": 124})

        with patch.object(studio.httpx, "AsyncClient", LayoutClient):
            result = await studio.ui_studio(
                {"action": "write", "kind": "component", "slug": "demo", "css": ".new{}"},
                {"usuario_id": 7},
            )

        self.assertTrue(result["ok"])
        body = LayoutClient.requests[1][2]
        self.assertEqual(body["layoutOverrides"]["Button:1"]["mobile"]["xPct"], 10)
        self.assertEqual(body["layerOrder"], ["Button:1"])

    async def test_view_uses_its_own_collection_and_preserves_partial_source(self):
        class ViewClient(FakeClient):
            requests = []

            async def request(self, method, url, json=None):
                type(self).requests.append((method, url, json))
                if not url.endswith("/labs/views/dashboard"):
                    raise AssertionError(f"url inesperada: {url}")
                if method == "GET":
                    return FakeResponse({"ok": True, "slug": "dashboard", "js": "function View() {}", "css": ".old{}", "updatedAt": 123})
                if method == "POST":
                    return FakeResponse({"ok": True, "updatedAt": 124})
                raise AssertionError(f"method inesperado: {method}")

        with patch.object(studio.httpx, "AsyncClient", ViewClient):
            result = await studio.ui_studio(
                {"action": "write", "kind": "view", "slug": "dashboard", "css": ".view{display:grid}", "include_source": True},
                {"usuario_id": 7},
            )

        self.assertTrue(result["ok"])
        self.assertEqual(result["kind"], "view")
        self.assertEqual(result["js"], "function View() {}")
        self.assertEqual(result["css"], ".view{display:grid}")
        self.assertIn("kind=view", result["url"])
        self.assertEqual(ViewClient.requests[1][2], {"js": "function View() {}", "css": ".view{display:grid}"})

    async def test_delete_artifact_uses_labs_delete_and_returns_deleted(self):
        emitted = []

        async def fake_emit(uid, event, payload):
            emitted.append((uid, event, payload))
            return 1

        with patch.object(studio.httpx, "AsyncClient", FakeClient), patch.object(studio, "emitir", fake_emit):
            result = await studio.ui_studio(
                {"action": "delete", "kind": "component", "slug": "demo"},
                {"usuario_id": 7},
            )

        self.assertTrue(result["ok"])
        self.assertTrue(result["deleted"])
        self.assertEqual(result["action"], "delete")
        self.assertNotIn("js", result)
        self.assertEqual(emitted[0][1], "ui_studio_artifact_changed")
        self.assertIs(emitted[0][2]["deleted"], True)
        self.assertEqual([item[0] for item in FakeClient.requests], ["DELETE"])

    async def test_delete_with_preview_never_attempts_preview_capture(self):
        async def fail_view_invoke(args, caller):
            raise AssertionError("delete no debe sincronizar ni capturar Preview")

        with patch.object(studio.httpx, "AsyncClient", FakeClient), patch.object(studio, "view_invoke", fail_view_invoke):
            result = await studio.ui_studio(
                {"action": "delete", "kind": "component", "slug": "demo", "preview": True},
                {"usuario_id": 7},
            )

        self.assertTrue(result["ok"])
        self.assertTrue(result["deleted"])
        self.assertNotIn("preview_live", result)
        self.assertNotIn("preview_error", result)

    async def test_read_preview_capture_never_mounts_or_navigates_ui_studio(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append((args, caller))
            return {
                "ok": True,
                "result": {
                    "dataUrl": "data:image/png;base64,AAAA",
                    "preview": {"kind": "component", "slug": "demo"},
                },
            }

        with patch.object(studio.httpx, "AsyncClient", FakeClient), patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio(
                {"action": "read", "kind": "component", "slug": "demo", "preview": True},
                {"usuario_id": 7},
            )

        self.assertTrue(result["ok"])
        self.assertTrue(result["preview_live"])
        self.assertEqual(len(calls), 1)
        request, caller = calls[0]
        self.assertEqual(request, {
            "view": "ui-studio",
            "action": "capture_preview",
            "args": {"kind": "component", "slug": "demo"},
            "mount": False,
            # no_target=true: UI Studio vive en el shell de Labs (su propia
            # window/surface). Sin esto, matchesSemanticTarget descarta el
            # request por windowId y el roundtrip muere por timeout.
            "no_target": True,
        })
        self.assertEqual(caller, {"usuario_id": 7})

    async def test_write_preview_sync_failure_never_captures_stale_frame(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append((args, caller))
            if args["action"] == "sync_preview":
                return {"ok": False, "error": "Preview visible no terminó de renderizar"}
            raise AssertionError("capture_preview no debe ejecutarse si sync_preview falla")

        with patch.object(studio.httpx, "AsyncClient", FakeClient), patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio(
                {
                    "action": "write",
                    "kind": "component",
                    "slug": "demo",
                    "js": "function Component(){ return html`<div>nuevo</div>`; }",
                    "css": ".demo{display:block}",
                    "preview": True,
                },
                {"usuario_id": 7},
            )

        self.assertTrue(result["ok"])
        self.assertEqual(result["preview_error"], "Preview visible no terminó de renderizar")
        self.assertNotIn("image", result)
        self.assertEqual([item[0]["action"] for item in calls], ["sync_preview"])
        self.assertIs(calls[0][0]["mount"], False)

    async def test_write_preview_syncs_exact_visible_render_before_capture_without_mounting(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append((args, caller))
            if args["action"] == "sync_preview":
                return {"ok": True, "result": {"renderToken": "component:main:123:test"}}
            return {
                "ok": True,
                "result": {
                    "dataUrl": "data:image/png;base64,BBBB",
                    "preview": {"kind": "component", "slug": "demo"},
                },
            }

        with patch.object(studio.httpx, "AsyncClient", FakeClient), patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio(
                {
                    "action": "write",
                    "kind": "component",
                    "slug": "demo",
                    "js": "function Component(){ return html`<div>nuevo</div>`; }",
                    "css": ".demo{display:block}",
                    "preview": True,
                },
                {"usuario_id": 7},
            )

        self.assertTrue(result["ok"])
        self.assertTrue(result["preview_live"])
        self.assertEqual([item[0]["action"] for item in calls], ["sync_preview", "capture_preview"])
        sync = calls[0][0]
        self.assertEqual(sync["args"], {"kind": "component", "slug": "demo", "updatedAt": 123})
        self.assertIs(sync["mount"], False)
        self.assertIs(calls[1][0]["mount"], False)

    async def test_preview_action_captures_visible_preview_without_reading_artifact(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append((args, caller))
            return {
                "ok": True,
                "result": {
                    "dataUrl": "data:image/png;base64,CCCC",
                    "preview": {"kind": "component", "slug": "demo"},
                },
            }

        class NoHttpClient:
            def __init__(self, *args, **kwargs):
                raise AssertionError("action=preview no debe tocar HTTP de Labs")

        with patch.object(studio.httpx, "AsyncClient", NoHttpClient), patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio(
                {"action": "preview", "kind": "component", "slug": "demo", "preview_slot": "secondary"},
                {"usuario_id": 7},
            )

        self.assertTrue(result["ok"])
        self.assertTrue(result["preview_live"])
        self.assertTrue(result["is_image"])
        self.assertEqual(result["image"], "data:image/png;base64,CCCC")
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][0], {
            "view": "ui-studio",
            "action": "capture_preview",
            "args": {"kind": "component", "slug": "demo", "slot": "secondary"},
            "mount": False,
            # no_target=true: ver nota en el test anterior (UI Studio vive en
            # su propio shell, no en el del caller).
            "no_target": True,
        })

    async def test_preview_action_fails_explicitly_when_preview_is_not_visible(self):
        async def fake_view_invoke(args, caller):
            return {
                "ok": False,
                "error": "No hay Preview vivo visible para component:demo.",
                "reason": "preview_not_visible",
            }

        with patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio(
                {"action": "preview", "kind": "component", "slug": "demo"},
                {"usuario_id": 7},
            )

        self.assertFalse(result["ok"])
        self.assertEqual(result["action"], "preview")
        self.assertEqual(result["reason"], "preview_not_visible")
        self.assertIn("No hay Preview vivo visible", result["error"])
        self.assertNotIn("image", result)

    async def test_control_without_image_returns_post_render_state_without_capture(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append(args)
            return {"ok": True, "result": {"ok": True, "studio": {"workspace": {"activePane": "left"}}}}

        with patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio({
                "action": "control",
                "pane": "left",
                "constructor": {"sidebar": "layers"},
            }, {"usuario_id": 7})

        self.assertTrue(result["ok"])
        self.assertNotIn("state", result)
        self.assertNotIn("image", result)
        self.assertNotIn("is_image", result)
        self.assertEqual([call["action"] for call in calls], ["control"])
        self.assertIs(calls[0]["mount"], False)

    async def test_control_with_image_returns_post_render_state_and_studio_capture(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append(args)
            if args["action"] == "control":
                return {"ok": True, "result": {
                    "ok": True,
                    "studio": {"workspace": {"activePane": "left"}},
                    "capture": {
                        "dataUrl": "data:image/png;base64,STUDIO",
                        "rect": {"left": 10, "top": 20, "width": 900, "height": 700},
                        "viewport": {"width": 1200, "height": 900},
                    },
                }}
            raise AssertionError(f"acción inesperada: {args['action']}")

        with patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio({
                "action": "control",
                "pane": "left",
                "constructor": {"sidebar": "layers"},
                "image": True,
            }, {"usuario_id": 7})

        self.assertTrue(result["ok"])
        self.assertTrue(result["is_image"])
        self.assertEqual(result["image"], "data:image/png;base64,STUDIO")
        self.assertNotIn("state", result)
        self.assertEqual([call["action"] for call in calls], ["control"])
        self.assertIs(calls[0]["args"]["image"], True)

    async def test_control_image_capture_failure_keeps_successful_control_result(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append(args)
            if args["action"] == "control":
                return {"ok": True, "result": {
                    "ok": True,
                    "studio": {"workspace": {"activePane": "left"}},
                    "imageError": "captura no disponible",
                }}
            raise AssertionError(f"acción inesperada: {args['action']}")

        with patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio({
                "action": "control",
                "pane": "left",
                "constructor": {"sidebar": "layers"},
                "image": True,
            }, {"usuario_id": 7})

        self.assertTrue(result["ok"])
        self.assertNotIn("state", result)
        self.assertEqual(result["image_error"], "captura no disponible")
        self.assertNotIn("image", result)
        self.assertEqual([call["action"] for call in calls], ["control"])
        self.assertIs(calls[0]["args"]["image"], True)

    async def test_status_without_image_returns_state_without_capture(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append(args)
            return {"ok": True, "result": {"ok": True, "workspace": {"split": False}}}

        with patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio({"action": "status"}, {"usuario_id": 7})

        self.assertTrue(result["ok"])
        self.assertNotIn("state", result)
        self.assertIn("única", result["text"])
        self.assertNotIn("image", result)
        self.assertEqual([call["action"] for call in calls], ["status"])
        self.assertIs(calls[0]["mount"], False)

    async def test_status_with_image_returns_state_and_capture_without_control(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append(args)
            if args["action"] == "status":
                return {"ok": True, "result": {
                    "ok": True,
                    "workspace": {"split": False},
                    "capture": {"dataUrl": "data:image/png;base64,STATUS"},
                }}
            raise AssertionError(f"acción inesperada: {args['action']}")

        with patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio({"action": "status", "image": True}, {"usuario_id": 7})

        self.assertTrue(result["ok"])
        self.assertNotIn("state", result)
        self.assertIn("única", result["text"])
        self.assertEqual(result["image"], "data:image/png;base64,STATUS")
        self.assertEqual([call["action"] for call in calls], ["status"])
        self.assertIs(calls[0]["args"]["image"], True)

    async def test_control_maps_all_semantic_live_controls_and_new_session(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append(args)
            return {"ok": True, "result": {"ok": True, "workspace": {}, "live": {"ok": True}}}

        with patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio({
                "action": "control",
                "layout": "split",
                "pane": "right",
                "new_session": True,
                "live": {
                    "kind": "component",
                    "slug": "demo",
                    "view": "split",
                    "editor_tab": "css",
                    "viewport": "desktop",
                    "preview_mode": "dual",
                    "secondary_viewport": "laptop",
                    "split_ratio": 37,
                    "action": "save",
                },
            }, {"usuario_id": 7})

        self.assertTrue(result["ok"])
        command = calls[0]["args"]["command"]
        self.assertEqual(command["layout"], "split")
        self.assertEqual(command["pane"], "right")
        self.assertIs(command["newSession"], True)
        self.assertEqual(command["live"], {
            "kind": "component",
            "slug": "demo",
            "view": "split",
            "editorTab": "css",
            "viewport": "desktop",
            "previewMode": "dual",
            "secondaryViewport": "laptop",
            "splitRatio": 37,
            "action": "save",
        })

    async def test_control_maps_view_template_import(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append(args)
            return {"ok": True, "result": {"ok": True, "workspace": {}, "live": {"ok": True}}}

        with patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio({
                "action": "control",
                "tool": "live-code",
                "live": {
                    "kind": "view",
                    "template": "aurora-labs",
                    "action": "import_template",
                },
            }, {"usuario_id": 7})

        self.assertTrue(result["ok"])
        self.assertEqual(calls[0]["args"]["command"]["live"], {
            "kind": "view",
            "template": "aurora-labs",
            "action": "import_template",
        })

    async def test_control_maps_constructor_and_pizarron_semantic_commands(self):
        calls = []

        async def fake_view_invoke(args, caller):
            calls.append(args)
            return {"ok": True, "result": {"ok": True, "workspace": {}}}

        with patch.object(studio, "view_invoke", fake_view_invoke):
            result = await studio.ui_studio({
                "action": "control",
                "pane": "left",
                "constructor": {
                    "action": "copy_code", "code_open": True, "selected_key": None,
                    "zoom": "reset", "frame": "mobile", "nudge": {"dx": 2, "dy": -1},
                    "patch_selected": {"x": 120, "props": {"text": "Guardar", "variant": "primary"}},
                    "sidebar": "layers", "layer_order": "front", "snap": True,
                },
            }, {"usuario_id": 7})
            self.assertTrue(result["ok"])
            command = calls[-1]["args"]["command"]["constructor"]
            self.assertEqual(command["codeOpen"], True)
            self.assertIsNone(command["selectedKey"])
            self.assertEqual(command["frame"], "mobile")
            self.assertEqual(command["patchSelected"]["x"], 120)
            self.assertEqual(command["patchSelected"]["props"]["text"], "Guardar")
            self.assertEqual(command["sidebar"], "layers")
            self.assertEqual(command["layerOrder"], "front")
            self.assertEqual(command["snap"], True)

            result = await studio.ui_studio({
                "action": "control",
                "pane": "left",
                "constructor": {"action": "undo"},
            }, {"usuario_id": 7})
            self.assertTrue(result["ok"])
            command = calls[-1]["args"]["command"]["constructor"]
            self.assertEqual(command["action"], "undo")

            result = await studio.ui_studio({
                "action": "control",
                "pizarron": {
                    "tool": "rect", "grid": False, "pages_open": True,
                    "page": 0, "page_action": "goto", "action": "export_svg",
                },
            }, {"usuario_id": 7})
            self.assertTrue(result["ok"])
            command = calls[-1]["args"]["command"]["pizarron"]
            self.assertEqual(command["tool"], "rect")
            self.assertEqual(command["pagesOpen"], True)
            self.assertEqual(command["pageAction"], "goto")


if __name__ == "__main__":
    unittest.main()

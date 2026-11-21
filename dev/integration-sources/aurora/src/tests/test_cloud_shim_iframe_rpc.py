"""Regression tests for the iframe-only, provider-neutral Pi cloud RPC."""

import asyncio
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import llm.cloud_shim as shim  # noqa: E402


def test_all_relay_providers_are_exposed():
    assert set(shim.PROVIDERS) == {
        "chatgpt", "gemini", "claude", "deepseek", "qwen",
        "grok", "perplexity", "kimi", "poe",
    }


def test_binding_requires_exact_target_and_provider_match(tmp_path):
    try:
        shim._BINDINGS_PATH = tmp_path / "bindings.json"
        shim._bindings_mem = {}
        valid = shim._normalize_binding({
            "providerId": "chatgpt",
            "paneId": "cloud:one",
            "surface": "assistant-cloud",
        }, usuario_id=7)
        assert valid["provider"] == "chatgpt"
        assert valid["paneId"] == "cloud:one"
        assert valid["usuarioId"] == 7

        # una tab SIN tabId exacto sigue rechazada (el RPC nunca adivina por host)
        try:
            shim._normalize_binding({
                "providerId": "chatgpt", "paneId": "tab:44", "surface": "tab",
            })
            assert False, "una tab sin tabId no puede ser endpoint RPC"
        except ValueError as exc:
            assert "tabId" in str(exc)

        # una tab CON tabId exacto sí (Fase 2): se enruta por tabId, no por host
        tab = shim._normalize_binding({
            "providerId": "chatgpt", "surface": "tab", "tabId": 44,
        })
        assert tab["surface"] == "tab" and tab["tabId"] == 44 and tab["paneId"] == "tab:44"

        shim._bindings_mem["pi-1"] = valid
        assert shim._binding_for("pi-1", "chatgpt")["paneId"] == "cloud:one"
        try:
            shim._binding_for("pi-1", "gemini")
            assert False, "provider mismatch must fail closed"
        except RuntimeError as exc:
            assert "no coincide" in str(exc) or "enlazado" in str(exc)
    finally:
        shim._bindings_mem = None


def test_snapshot_identity_detects_equal_text_as_new_turn():
    baseline = {
        "turnos": 3, "turnId": "old", "firmas": ["same"],
        "thinking": "", "answer": "igual",
    }
    repeated = {
        "turnos": 4, "turnId": "new", "firmas": ["same", "same"],
        "thinking": "", "answer": "igual",
    }
    assert shim._is_new_snapshot(repeated, baseline) is True


def test_provider_neutral_delivery_cycle(monkeypatch):
    reads = [
        {
            "texto": "respuesta vieja", "turnos": 1, "usuarios": 1,
            "turnId": "old", "firmas": ["old"], "generando": False,
        },
        {
            "texto": "[thinking]\nrazón\n[/thinking]\n\nrespuesta", "turnos": 2,
            "usuarios": 2, "turnId": "new", "firmas": ["old", "new"],
            "generando": False,
        },
        {
            "texto": "[thinking]\nrazón\n[/thinking]\n\nrespuesta", "turnos": 2,
            "usuarios": 2, "turnId": "new", "firmas": ["old", "new"],
            "generando": False,
        },
    ]
    calls = []

    async def fake_relay(binding, op, payload=None, timeout=12.0):
        del timeout
        calls.append((binding["provider"], binding["paneId"], op, payload))
        if op == "read":
            return {"ok": True, **reads.pop(0)}
        if op == "estado":
            return {"ok": True, "provider": binding["provider"], "composer": True, "generando": False}
        if op in ("text", "submit"):
            return {"ok": True}
        raise AssertionError(f"unexpected op {op}")

    monkeypatch.setattr(shim, "_relay_op", fake_relay)
    monkeypatch.setattr(shim, "_POLL_S", 0)

    async def run():
        output = []
        async for item in shim._deliver_and_read(
            {"provider": "gemini", "paneId": "cloud:g", "surface": "assistant-cloud"},
            "hola", False, {},
        ):
            output.append(item)
        return output

    output = asyncio.run(run())
    assert output[-1] == ("razón", "respuesta")
    assert ("gemini", "cloud:g", "text", "hola") in calls
    assert ("gemini", "cloud:g", "submit", None) in calls
    assert all(pane == "cloud:g" for _, pane, _, _ in calls)

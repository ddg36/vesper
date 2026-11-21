import asyncio
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from pi.bridge import PiBridge


def test_pi_builtin_confirmation_obeys_shared_allow_and_deny(monkeypatch):
    instance = PiBridge(None)
    sent = []

    async def send(payload):
        sent.append(payload)

    monkeypatch.setattr(instance, "send", send)

    async def run():
        async def allow(): return "allow"
        monkeypatch.setattr(instance, "_approval_mode", allow)
        assert await instance._pedir_confirmacion("fixture", "message") is True

        async def deny(): return "deny"
        monkeypatch.setattr(instance, "_approval_mode", deny)
        assert await instance._pedir_confirmacion("fixture", "message") is False

    asyncio.run(run())
    assert sent == []


def test_pi_extension_confirmation_auto_resolves_from_shared_policy(monkeypatch):
    instance = PiBridge(None)
    replies = []

    class Process:
        async def enviar(self, payload):
            replies.append(payload)

    async def allow(): return "allow"
    monkeypatch.setattr(instance, "_approval_mode", allow)
    monkeypatch.setattr(instance, "_proceso_actual", lambda: Process())
    asyncio.run(instance._ui_request({
        "method": "confirm", "id": "confirm-1", "title": "Fixture", "message": "Continue?",
    }))
    assert replies == [{
        "type": "extension_ui_response", "id": "confirm-1", "confirmed": True,
    }]
    assert instance._confirm_id is None

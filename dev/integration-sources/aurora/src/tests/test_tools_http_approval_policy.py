import asyncio
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from tools import router


class _State:
    usuario_id = 7


class _Request:
    state = _State()


def test_http_tool_run_uses_shared_policy_and_replays_as_approved(monkeypatch):
    calls = []

    async def fake_run(name, args, caller, approved=False):
        calls.append((name, approved, caller["usuario_id"]))
        if not approved:
            return {"ok": False, "approval_required": True}
        return {"ok": True, "data": {"ran": True}}

    async def fake_approval(name, args, usuario_id=None, timeout=None):
        assert (name, usuario_id, timeout) == ("browser_task", 7, 120)
        return True

    monkeypatch.setattr(router, "run_tool", fake_run)
    monkeypatch.setattr(router, "request_approval", fake_approval)
    result = asyncio.run(router.tools_run.fn(
        _Request(), "browser_task", {"arguments": {"objective": "fixture"}},
    ))
    assert result["ok"] is True
    assert calls == [("browser_task", False, 7), ("browser_task", True, 7)]


def test_http_tool_run_returns_policy_denial_without_executing(monkeypatch):
    calls = []

    async def fake_run(name, args, caller, approved=False):
        calls.append(approved)
        return {"ok": False, "approval_required": True}

    async def deny(*args, **kwargs):
        return False

    monkeypatch.setattr(router, "run_tool", fake_run)
    monkeypatch.setattr(router, "request_approval", deny)
    result = asyncio.run(router.tools_run.fn(_Request(), "browser_task", {"objective": "fixture"}))
    assert result["blocked"] is True and result["approved"] is False
    assert calls == [False]

import asyncio

import db.auth as auth
from mcp import approvals


def _setup(monkeypatch, mode):
    async def not_system(_uid):
        return False

    async def fixed_mode(_uid):
        return mode

    monkeypatch.setattr(auth, "es_usuario_sistema", not_system)
    monkeypatch.setattr(approvals, "get_approval_mode", fixed_mode)


async def _decide_when_pending(decision):
    for _ in range(50):
        pending = await approvals.list_pending(None)
        if pending:
            return await approvals.decide(pending[0]["id"], decision, None)
        await asyncio.sleep(0.02)
    return False


def test_allow_mode_skips_prompt_without_force(monkeypatch):
    _setup(monkeypatch, "allow")
    assert asyncio.run(approvals.request_approval("bash", {"command": "ls"}, timeout=1)) is True


def test_force_asks_even_in_allow_mode(monkeypatch):
    _setup(monkeypatch, "allow")

    async def scenario(decision):
        task = asyncio.create_task(
            approvals.request_approval("bash", {"command": "rm -rf /"}, timeout=5, force=True))
        decided = await _decide_when_pending(decision)
        return decided, await task

    assert asyncio.run(scenario("allow")) == (True, True)
    assert asyncio.run(scenario("deny")) == (True, False)


def test_force_times_out_as_deny(monkeypatch):
    _setup(monkeypatch, "allow")
    assert asyncio.run(approvals.request_approval("bash", {}, timeout=0.1, force=True)) is False


def test_deny_mode_still_denies_with_force(monkeypatch):
    _setup(monkeypatch, "deny")
    assert asyncio.run(approvals.request_approval("bash", {}, timeout=1, force=True)) is False

import asyncio
import pathlib
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from tools import browser_task as module


@pytest.fixture(autouse=True)
def isolate_history_db(monkeypatch):
    async def unavailable():
        raise RuntimeError("DB aislada en unit test")

    monkeypatch.setattr(module, "get_db", unavailable)


def test_task_uses_gateway_and_step_capability_is_user_scoped(monkeypatch):
    module._TASKS.clear()
    module._ACTIVOS.clear()

    async def targets():
        return [{"targetId": "page-1", "type": "page", "title": "Fixture", "url": "https://fixture.test"}]

    async def call(method, params=None, **kwargs):
        assert method == "Runtime.evaluate"
        return {"result": {"value": {
            "title": "Fixture", "url": "https://fixture.test", "text": "hello",
            "interactive": [], "viewport": {"width": 800, "height": 600},
        }}}

    async def emit(*args, **kwargs):
        return None

    monkeypatch.setattr(module.gateway, "targets", targets)
    monkeypatch.setattr(module.gateway, "call", call)
    monkeypatch.setattr(module, "emitir", emit)

    async def run():
        started = await module.browser_task({"objective": "read fixture", "max_steps": 3}, {"usuario_id": 4})
        task_id = started["data"]["task_id"]
        denied = await module.browser_task_step(
            {"task_id": task_id, "action": "read", "target_id": "page-1"}, {"usuario_id": 9},
        )
        read = await module.browser_task_step(
            {"task_id": task_id, "action": "read", "target_id": "page-1"}, {"usuario_id": 4},
        )
        finished = await module.browser_task_step(
            {"task_id": task_id, "action": "finish"}, {"usuario_id": 4},
        )
        return started, denied, read, finished

    started, denied, read, finished = asyncio.run(run())
    assert started["ok"] and "browser_task_step" in started["resultado"]
    assert not denied["ok"] and "otro usuario" in denied["error"]
    assert read["ok"] and read["data"]["title"] == "Fixture"
    assert finished["ok"] and finished["data"]["status"] == "finished"


def test_task_contract_no_longer_depends_on_browser_use():
    source = pathlib.Path(module.__file__).read_text(encoding="utf-8")
    handler = source[source.index("async def browser_task("):source.index("async def browser_task_step(")]
    assert "browser_use" not in handler


def test_finish_remains_available_after_step_budget_is_reached(monkeypatch):
    module._TASKS.clear()
    module._ACTIVOS.clear()

    async def targets():
        return [{"targetId": "page-1", "type": "page", "title": "Fixture", "url": "https://fixture.test"}]

    async def call(*args, **kwargs):
        return {"result": {"value": {"title": "Fixture", "url": "https://fixture.test", "interactive": []}}}

    async def emit(*args, **kwargs):
        return None

    monkeypatch.setattr(module.gateway, "targets", targets)
    monkeypatch.setattr(module.gateway, "call", call)
    monkeypatch.setattr(module, "emitir", emit)

    async def run():
        started = await module.browser_task({"objective": "fixture", "max_steps": 1}, {"usuario_id": 4})
        task_id = started["data"]["task_id"]
        read = await module.browser_task_step(
            {"task_id": task_id, "action": "read", "target_id": "page-1"}, {"usuario_id": 4},
        )
        finished = await module.browser_task_step(
            {"task_id": task_id, "action": "finish"}, {"usuario_id": 4},
        )
        return read, finished

    read, finished = asyncio.run(run())
    assert read["ok"] is True
    assert finished["ok"] is True
    assert finished["data"]["status"] == "finished"

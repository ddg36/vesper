import asyncio
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from db.auth import SERVICE_TOKEN
from pi.proceso import PiProceso
from pi import bridge


def test_pi_process_restarts_when_real_user_identity_arrives(monkeypatch):
    calls = []

    class Running:
        returncode = None

    process = PiProceso(argv=['fixture'])
    process.proc = Running()
    process._spawned_aurora_token = SERVICE_TOKEN

    async def stop():
        calls.append(('stop', process._spawned_aurora_token))
        process.proc = None
        process._spawned_aurora_token = None

    async def spawn():
        calls.append(('spawn', process.aurora_token))
        process.proc = Running()
        process._spawned_aurora_token = process.aurora_token

    monkeypatch.setattr(process, 'parar', stop)
    monkeypatch.setattr(process, '_spawn', spawn)
    process.bind_aurora_token('user-token')
    asyncio.run(process.ensure())
    assert calls == [('stop', SERVICE_TOKEN), ('spawn', 'user-token')]


def test_bridge_binds_its_authenticated_token_to_lane(monkeypatch):
    captured = []
    expected = object()
    monkeypatch.setattr(bridge, 'get_proceso',
                        lambda chat_id, **options: captured.append((chat_id, options)) or expected)
    instance = bridge.PiBridge(None, aurora_token='user-token')
    instance._chat_id = 42
    assert instance._proceso_actual() is expected
    assert captured == [(42, {'aurora_token': 'user-token'})]

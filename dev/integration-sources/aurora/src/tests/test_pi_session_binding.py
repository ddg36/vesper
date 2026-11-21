import asyncio
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from pi import bridge


def test_new_chat_binds_source_session_before_switching_lane(monkeypatch, tmp_path):
    path = tmp_path / 'fork.jsonl'
    path.write_text('{}\n')
    monkeypatch.setattr(bridge, '_RUTA_MAPA', tmp_path / 'map.json')
    monkeypatch.setattr(bridge, '_locks', {})
    monkeypatch.setattr(bridge, '_sesiones_cargadas', {})
    calls = []

    class Process:
        generacion = 3
        async def ensure(self):
            pass
        async def pedir(self, command):
            calls.append((self.name, command))
            if command['type'] == 'get_state':
                return {'success': True, 'data': {'sessionFile': str(path) if self.name == 'old' else '/wrong.jsonl'}}
            return {'success': True, 'data': {}}

    old, new = Process(), Process()
    old.name, new.name = 'old', 'new'
    monkeypatch.setattr(bridge, 'get_proceso', lambda cid: old if cid == 1 else new)
    instance = bridge.PiBridge(None)
    instance._chat_id = 1
    async def snapshot(_):
        pass
    monkeypatch.setattr(instance, '_enviar_session_snapshot', snapshot)
    asyncio.run(instance.vincular_sesion_actual(2))
    assert json.loads(bridge._RUTA_MAPA.read_text()) == {'2': str(path)}
    assert calls[0] == ('old', {'type': 'get_state'})
    assert calls[1] == ('new', {'type': 'switch_session', 'sessionPath': str(path)})
    assert bridge._sesiones_cargadas['2'] == (3, '2')


def test_cancelled_fork_never_creates_binding(monkeypatch):
    sent = []
    class Process:
        async def pedir(self, command):
            assert command['type'] == 'fork'
            return {'success': True, 'data': {'cancelled': True}}
    instance = bridge.PiBridge(None)
    async def send(message):
        sent.append(message)
    monkeypatch.setattr(instance, 'send', send)
    asyncio.run(instance._builtin(Process(), 'fork', 'entry', 1))
    assert not any(m.get('data', {}).get('sessionPath') for m in sent)


def test_extension_notifications_are_not_assistant_tokens(monkeypatch):
    sent = []
    instance = bridge.PiBridge(None)
    async def send(message):
        sent.append(message)
    monkeypatch.setattr(instance, 'send', send)
    async def run():
        await instance._ui_request({'method': 'notify', 'message': 'Tool Forge: 2 capacidad(es) activa(s) incorporadas'})
        await instance._ui_request({'method': 'notify', 'message': 'Extensión lista'})
    asyncio.run(run())
    assert sent[0]['pi_runtime']['forge_count'] == 2
    assert sent[1]['type'] == 'pi_notification'
    assert not any(m['type'] == 'token' for m in sent)


def test_cancelled_resume_keeps_mapping_and_does_not_start_empty_session(monkeypatch, tmp_path):
    path = tmp_path / 'session.jsonl'
    path.write_text('{}\n')
    monkeypatch.setattr(bridge, '_RUTA_MAPA', tmp_path / 'map.json')
    bridge._guardar_mapa({'1': str(path)})
    monkeypatch.setattr(bridge, '_sesiones_cargadas', {})

    class Process:
        generacion = 1
        async def pedir(self, command):
            assert command['type'] == 'switch_session'
            return {'success': True, 'data': {'cancelled': True}}

    import pytest
    with pytest.raises(RuntimeError, match='canceló'):
        asyncio.run(bridge._asegurar_sesion(Process(), 1))
    assert bridge._cargar_mapa() == {'1': str(path)}
    assert not bridge._sesiones_cargadas


def test_session_context_uses_active_branch_and_preserves_model():
    class Process:
        async def pedir(self, command, **kwargs):
            if command['type'] == 'get_state':
                return {'success': True, 'data': {'model': {'provider': 'local', 'id': 'same-id'}}}
            return {'success': True, 'data': {'leafId': 'assistant', 'entries': [
                {'id': 'user-active', 'type': 'message', 'message': {'role': 'user'}},
                {'id': 'assistant', 'parentId': 'user-active', 'type': 'message', 'message': {'role': 'assistant'}},
                {'id': 'user-other-branch', 'type': 'message', 'message': {'role': 'user'}},
            ]}}

    result = asyncio.run(bridge.PiBridge(None)._session_context(Process()))
    assert result['lastUserEntryId'] == 'user-active'
    assert result['model'] == {'provider': 'local', 'id': 'same-id'}


def test_model_command_disambiguates_provider(monkeypatch):
    sent, selected = [], []
    class Process:
        async def pedir(self, command):
            if command['type'] == 'get_available_models':
                return {'success': True, 'data': {'models': [
                    {'provider': 'cloud', 'id': 'same-id'}, {'provider': 'local', 'id': 'same-id'}]}}
            assert command['type'] == 'set_model'
            selected.append(command)
            return {'success': True}
    instance = bridge.PiBridge(None)
    async def send(message):
        sent.append(message)
    monkeypatch.setattr(instance, 'send', send)
    asyncio.run(instance._builtin(Process(), 'model', 'local::same-id', 1))
    assert selected == [{'type': 'set_model', 'provider': 'local', 'modelId': 'same-id'}]
    assert sent[0]['data']['modelo'] == 'local::same-id'

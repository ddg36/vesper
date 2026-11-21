import asyncio
import pathlib
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from pi import bridge

MODELS = [{'provider': 'local', 'id': 'same'}, {'provider': 'cloud', 'id': 'same'},
          {'provider': 'local', 'id': 'unique'}]


def test_legacy_favorites_preserve_ambiguity_and_normalize_unique_ids():
    assert bridge._normalizar_favoritos(MODELS, ['same', 'unique', 'local/unique', 'gone']) == [
        'same', 'local::unique', 'gone']
    with pytest.raises(ValueError, match='varios proveedores'):
        bridge._resolver_favorito(MODELS, 'same')
    assert bridge._resolver_favorito(MODELS, 'cloud::same') == MODELS[1]


def test_native_scope_save_reopens_only_bound_session(monkeypatch):
    calls, sent = [], []
    class Process:
        async def pedir(self, command):
            return {'success': True, 'data': {'sessionFile': '/fixture.jsonl'}}
        async def parar(self): calls.append('stop')
        async def ensure(self): calls.append('start')
    process = Process()
    instance = bridge.PiBridge(None)
    async def control(proc, action, **options):
        assert proc is process and action == 'model-config'
        calls.append(options)
        return {'patterns': ['local/unique'], 'selected': ['local/unique'], 'models': []}
    async def persist(proc, path):
        assert proc is process and path == '/fixture.jsonl'
        calls.append('persist')
    async def bind(proc, chat):
        assert proc is process and chat == 901
        calls.append('bind')
    async def send(message): sent.append(message)
    monkeypatch.setattr(instance, '_control_sesion', control)
    monkeypatch.setattr(instance, '_persistir_sesion_vacia', persist)
    monkeypatch.setattr(instance, 'send', send)
    monkeypatch.setattr(bridge, '_asegurar_sesion', bind)
    asyncio.run(instance._builtin(process, 'scoped-models', 'save {"patterns":["local/unique"],"thinking":[]}', 901))
    assert calls == [{'patterns':['local/unique'], 'thinking':[]}, 'persist', 'stop', 'start', 'bind', {}]
    assert sent[0]['data']['patterns'] == ['local/unique']


def test_queue_routes_images_and_native_rejections(monkeypatch):
    commands = []
    class Process:
        async def ensure(self): pass
        async def pedir(self, command):
            commands.append(command)
            return {'success': command['type'] != 'follow_up', 'error': 'Native rejection'}
    process = Process()
    chats = []
    monkeypatch.setattr(bridge, 'get_proceso', lambda chat: chats.append(chat) or process)
    async def bind(*args): pass
    monkeypatch.setattr(bridge, '_asegurar_sesion', bind)
    instance = bridge.PiBridge(None)
    async def run():
        await instance.manejar_cola({'operation': 'steer', 'chat_id': 901, 'message': [
            {'type': 'text', 'text': 'look'},
            {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,YQ=='}}]})
        with pytest.raises(RuntimeError, match='Native rejection'):
            await instance.manejar_cola({'operation': 'follow_up', 'chat_id': 901, 'message': 'later'})
        with pytest.raises(ValueError, match='vacío'):
            await instance.manejar_cola({'operation': 'steer', 'chat_id': 901, 'message': ''})
        with pytest.raises(ValueError):
            await instance.manejar_cola({'operation': 'prompt', 'chat_id': 901})
        with pytest.raises(ValueError):
            await instance.manejar_cola({'operation': 'clear_queue'})
    asyncio.run(run())
    assert set(chats) == {901}
    assert commands == [
        {'type': 'steer', 'message': 'look', 'images': [{'type': 'image', 'mimeType': 'image/png', 'data': 'YQ=='}]},
        {'type': 'follow_up', 'message': 'later'}]


def test_extension_ui_keeps_chat_identity_without_assistant_messages(monkeypatch):
    instance = bridge.PiBridge(None)
    instance._chat_id = 901
    sent = []
    async def send(message): sent.append(message)
    monkeypatch.setattr(instance, 'send', send)
    async def run():
        for event in [
            {'method': 'setStatus', 'statusKey': 'progress', 'statusText': 'Ready'},
            {'method': 'setStatus', 'statusKey': 'progress'},
            {'method': 'setTitle', 'title': 'Astra'},
            {'method': 'set_editor_text', 'text': 'draft'},
            {'method': 'setWidget', 'widgetKey': 'test', 'widgetLines': ['widget'], 'widgetPlacement': 'belowEditor'},
        ]:
            await instance._ui_request(event)
    asyncio.run(run())
    assert all(message['chat_id'] == 901 for message in sent)
    assert [message['type'] for message in sent] == ['widget', 'widget', 'pi_extension_ui', 'pi_extension_ui', 'widget']
    assert sent[1]['lines'] is None
    assert sent[2]['text'] == 'Astra'
    assert sent[3]['text'] == 'draft'
    assert sent[4]['placement'] == 'belowEditor'


def test_cancel_targets_native_retry_without_aborting_agent(monkeypatch):
    commands, sent = [], []
    class Process:
        async def pedir(self, command, **kwargs):
            commands.append(command)
            return {'success': True}
    instance = bridge.PiBridge(None)
    instance._auto_retry_active = True
    monkeypatch.setattr(instance, '_proceso_actual', lambda: Process())
    async def send(message): sent.append(message)
    monkeypatch.setattr(instance, 'send', send)
    asyncio.run(instance.cancelar())
    assert commands == [{'type': 'abort_retry'}]
    assert sent == [{'type': 'done', 'cancelled': True}]
    assert instance.fin.is_set()
    assert instance._auto_retry_active is False


@pytest.mark.parametrize('direction', ['forward', 'backward'])
def test_cycle_uses_requested_chat_and_native_scope(monkeypatch, direction):
    calls, chats, sent = [], [], []
    class Process:
        async def ensure(self): pass
        async def pedir(self, command):
            calls.append(command)
            return {'success': True, 'data': {'model': MODELS[1]}}
    process = Process()
    monkeypatch.setattr(bridge, 'get_proceso', lambda chat: chats.append(chat) or process)
    async def noop(*args, **kwargs): pass
    monkeypatch.setattr(bridge, '_asegurar_sesion', noop)
    instance = bridge.PiBridge(None)
    instance._chat_id = 111
    monkeypatch.setattr(instance, '_enviar_pi_footer', noop)
    async def control(proc, action):
        assert proc is process and action == 'cycle-backward'
        calls.append(action)
        return {'model': MODELS[1]}
    monkeypatch.setattr(instance, '_control_sesion', control)
    async def send(message): sent.append(message)
    monkeypatch.setattr(instance, 'send', send)
    asyncio.run(instance.manejar_cycle_model(902, direction))
    assert chats == [902]
    assert calls == ([{'type': 'cycle_model'}] if direction == 'forward' else ['cycle-backward'])
    assert sent == [{'type': 'model_cycled', 'model': {'provider': 'cloud', 'id': 'same'}}]


def test_interface_reads_native_shortcuts_without_credentials():
    from pi.interfaz import leer_interfaz
    data = asyncio.run(leer_interfaz())
    assert data['doubleEscapeAction'] in ('tree', 'fork', 'none')
    assert 'app.model.select' in data['bindings']
    assert any(action['id'] == 'app.session.tree' for action in data['actions'])
    assert {command['name'] for command in data['commands']} <= set(bridge._BUILTINS)
    assert data['mermaidRenderingMode'] in ('off', 'final', 'streaming')
    assert isinstance(data['showCacheMissNotices'], bool)
    assert isinstance(data['showImages'], bool)
    assert data['imageWidthCells'] > 0
    assert data['editorPaddingX'] >= 0
    assert data['outputPad'] in (0, 1)
    assert data['autocompleteMaxVisible'] > 0
    assert set(data) == {
        'bindings', 'actions', 'commands', 'doubleEscapeAction', 'treeFilterMode',
        'hideThinkingBlock', 'mermaidRenderingMode', 'showCacheMissNotices',
        'showImages', 'imageWidthCells', 'editorPaddingX', 'outputPad',
        'autocompleteMaxVisible', 'quietStartup', 'collapseChangelog', 'defaultModel'}


def test_tree_labels_belong_to_native_tree_nodes_and_keep_fold_ancestry():
    root = {'entry': {'id': 'root', 'type': 'message', 'message': {'role': 'user', 'content': 'hello'}},
            'label': 'Keep this', 'labelTimestamp': '2026-09-06T00:00:00Z', 'children': [
                {'entry': {'id': 'child', 'type': 'message', 'message': {'role': 'assistant', 'content': 'hi'}}, 'children': []}]}
    labeled = bridge._arbol_a_nodos([root], 'child', 'labeled-only')
    assert [n['id'] for n in labeled] == ['root']
    assert labeled[0]['label'] == 'Keep this'
    assert labeled[0]['hasChildren'] is True
    all_nodes = bridge._arbol_a_nodos([root], 'child', 'all')
    assert all_nodes[1]['ancestors'] == ['root']


def test_tree_custom_summary_and_cancelled_navigation(monkeypatch):
    instance = bridge.PiBridge(None)
    sent, options = [], []
    class Process:
        async def pedir(self, command):
            assert command['type'] == 'get_entries'
            return {'success': True, 'data': {'entries': [{'id': 'target', 'message': {'role': 'user', 'content': 'draft'}}]}}
    async def control(process, action, **kwargs):
        options.append(kwargs)
        return {'cancelled': True}
    async def send(message): sent.append(message)
    monkeypatch.setattr(instance, '_control_sesion', control)
    monkeypatch.setattr(instance, 'send', send)
    asyncio.run(instance._builtin(Process(), 'tree', '--navigate {"targetId":"target","summarize":true,"customInstructions":"Preserva archivos y decisiones\\npendientes"}', 901))
    assert options == [{'targetId': 'target', 'summarize': True, 'customInstructions': 'Preserva archivos y decisiones\npendientes'}]
    result = next(m['data'] for m in sent if m['type'] == 'command_result')
    assert 'cancelado' in result['texto']
    assert 'prefill' not in result and 'refreshHistory' not in result

"""DOM revisions must reach Pi intact, without publishing a mutable SSE prefix."""
import asyncio
import json
import pathlib
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import llm.cloud_shim as shim


@pytest.mark.parametrize('draft,expected', [
    ('Sí \ud83d', ''),
    ('Sí �', ''),
    ('Sí 😎 **azu**', ''),
    ('Sí 😎 **azul**.\n\nOtro **colo**', 'Sí 😎 **azul**.\n\n'),
    ('1. **Rojo** completo.\n2. **Azu**', '1. **Rojo** completo.\n'),
    ('Intro\n\n```python\nx = 1\n\nx = 2\n```', 'Intro\n\n'),
    ('Intro\n\n```python\nx = 1\n\n', 'Intro\n\n'),
    ('Intro\n\n~~~text\na\n\nb\n~~~\n\nFin', 'Intro\n\n~~~text\na\n\nb\n~~~\n\n'),
])
def test_open_block_is_not_an_append_only_delta(draft, expected):
    assert shim._stable_stream_prefix(draft) == expected


def test_delivery_keeps_revised_snapshot(monkeypatch):
    answers = iter(['vieja', 'Sí �', 'Sí 😎 **azu**', 'Sí 😎 **azul**.', 'Sí 😎 **azul**.'])
    reads = 0

    async def relay(binding, op, payload=None, timeout=12):
        nonlocal reads
        if op == 'read':
            text = next(answers)
            reads += 1
            return {'ok': True, 'texto': text, 'turnos': min(reads, 2),
                    'turnId': 'old' if reads == 1 else 'new', 'generando': reads in (2, 3)}
        return {'ok': True, 'composer': True, 'generando': reads in (2, 3)}

    monkeypatch.setattr(shim, '_relay_op', relay)
    monkeypatch.setattr(shim, '_POLL_S', 0)

    async def run():
        return [item async for item in shim._deliver_and_read(
            {'provider': 'chatgpt', 'paneId': 'test'}, 'hola', False)]

    output = asyncio.run(run())
    assert output[-1] == ('', 'Sí 😎 **azul**.')
    assert len(output) == 3


def test_sse_reassembles_emoji_markdown_and_final_block(monkeypatch):
    binding = {'provider': 'chatgpt', 'paneId': 'test', 'surface': 'assistant-cloud'}
    final = 'Sí 😎 **azul**.\n\nSegundo **color** completo.'
    snapshots = ['Sí �', 'Sí 😎 **azu**', 'Sí 😎 **azul**.\n\nSegundo **co**', final]

    class Request:
        headers = {'session_id': 'test'}

        async def json(self):
            return {'model': 'chatgpt', 'stream': True, 'messages': [{'role': 'user', 'content': 'hola'}]}

    async def turn(*args):
        for text in snapshots:
            yield '', text

    monkeypatch.setattr(shim, '_binding_for', lambda *args: binding)
    monkeypatch.setattr(shim, '_stateful', lambda: False)
    monkeypatch.setattr(shim, '_deliver_and_read', turn)
    monkeypatch.setattr(shim, '_pane_locks', {})
    monkeypatch.setattr(shim, '_rpc_gate', asyncio.Lock())

    async def run():
        response = await shim.chat_completions.fn(Request())
        return [chunk async for chunk in response.iterator]

    chunks = asyncio.run(run())
    packets = [json.loads(chunk[6:]) for chunk in chunks if chunk.startswith('data: {')]
    deltas = [p['choices'][0]['delta'].get('content', '') for p in packets if p.get('choices')]
    assert ''.join(deltas) == final
    assert 'Sí 😎 **azul**.\n\n' in deltas  # still streams completed blocks
    assert chunks[-1] == 'data: [DONE]\n\n'


def test_surface_identity_survives_binding_and_relay(monkeypatch):
    binding = shim._normalize_binding({'providerId': 'chatgpt', 'paneId': 'shared',
                                      'surfaceInstanceId': 'own-tab'})
    calls = []

    async def ext(cmd, params, **kwargs):
        calls.append((cmd, params))
        return {}

    monkeypatch.setattr(shim, 'ext_cmd', ext)
    asyncio.run(shim._relay_op(binding, 'read'))
    assert calls == [('provider_rpc', {'providerId': 'chatgpt', 'paneId': 'shared',
                                      'op': 'read', 'surfaceInstanceId': 'own-tab'})]


def test_stream_does_not_duplicate_tool_block_as_assistant_text(monkeypatch):
    binding = {'provider': 'chatgpt', 'paneId': 'test', 'surface': 'assistant-cloud'}
    final = 'Voy a leerlo.\n```json\n{"tool":"read","args":{"path":"/x"}}\n```'

    class Request:
        headers = {'session_id': 'test'}

        async def json(self):
            return {
                'model': 'chatgpt', 'stream': True,
                'messages': [{'role': 'user', 'content': 'lee /x'}],
                'tools': [{'type': 'function', 'function': {
                    'name': 'read', 'parameters': {'type': 'object'},
                }}],
            }

    async def turn(*args):
        yield '', final

    monkeypatch.setattr(shim, '_binding_for', lambda *args: binding)
    monkeypatch.setattr(shim, '_stateful', lambda: False)
    monkeypatch.setattr(shim, '_deliver_and_read', turn)
    monkeypatch.setattr(shim, '_pane_locks', {})
    monkeypatch.setattr(shim, '_rpc_gate', asyncio.Lock())

    async def run():
        response = await shim.chat_completions.fn(Request())
        return [chunk async for chunk in response.iterator]

    chunks = asyncio.run(run())
    packets = [json.loads(chunk[6:]) for chunk in chunks if chunk.startswith('data: {')]
    deltas = [p['choices'][0]['delta'] for p in packets if p.get('choices')]
    text = ''.join(delta.get('content') or '' for delta in deltas)
    tool_calls = [delta['tool_calls'] for delta in deltas if delta.get('tool_calls')]
    assert text.strip() == 'Voy a leerlo.'
    assert '```json' not in text
    assert tool_calls[0][0]['function']['name'] == 'read'
    assert sum(p['choices'][0]['finish_reason'] == 'tool_calls'
               for p in packets if p.get('choices')) == 1

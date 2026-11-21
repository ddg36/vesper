import asyncio
import pathlib
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from pi.bridge import PiBridge


@pytest.mark.parametrize('cancelled,exit_code', [(False, 0), (False, 7), (True, None)])
def test_shell_stream_is_correlated_bounded_and_finalized(cancelled, exit_code):
    instance = PiBridge(None)
    sent = []
    async def send(message): sent.append(message)
    instance.send = send
    class Process:
        async def pedir(self, command, timeout):
            assert instance._bash_active and command['excludeFromContext']
            await instance.evento_pi({'type': 'bash_execution_update', 'id': 'other', 'delta': 'FOREIGN'})
            await instance.evento_pi({'type': 'bash_execution_update', 'id': command['id'], 'delta': 'x' * 70000})
            await instance.evento_pi({'type': 'bash_execution_update', 'id': command['id'], 'delta': 'END'})
            return {'success': True, 'data': {'output': 'official final', 'exitCode': exit_code,
                    'cancelled': cancelled, 'fullOutputPath': '/native/output'}}
    asyncio.run(instance._ejecutar_bash(Process(), 'printf test', True))
    events = [message['event'] for message in sent]
    assert [e['type'] for e in events] == ['tool_execution_start', 'tool_execution_update', 'tool_execution_update', 'tool_execution_end']
    assert len(events[1]['partialResult']['content'][0]['text']) == 65536
    assert events[2]['partialResult']['content'][0]['text'].endswith('END')
    assert len({e['toolCallId'] for e in events}) == 1
    assert events[-1]['isError'] == (cancelled or exit_code == 7)
    assert events[-1]['result']['content'][0]['text'] == 'official final'
    assert events[-1]['result']['details']['fullOutputPath'] == '/native/output'
    assert instance._bash_stream is None and not instance._bash_active


def test_shell_rpc_rejection_closes_live_tool():
    instance = PiBridge(None)
    sent = []
    async def send(message): sent.append(message)
    instance.send = send
    class Process:
        async def pedir(self, *args, **kwargs):
            return {'success': False, 'error': 'native failure'}
    with pytest.raises(RuntimeError, match='native failure'):
        asyncio.run(instance._ejecutar_bash(Process(), 'nope'))
    assert sent[-1]['event']['type'] == 'tool_execution_end'
    assert sent[-1]['event']['isError']
    assert instance._bash_stream is None and not instance._bash_active


def test_native_delta_with_request_id_does_not_resolve_rpc():
    from pi.proceso import PiProceso
    async def run():
        events = []
        async def on_event(event): events.append(event)
        process = PiProceso(on_event=on_event, argv=['fixture'])
        async def send(command):
            assert command['id'] == 'bash-fixture'
            await process._despachar({'type': 'bash_execution_update', 'id': command['id'], 'delta': 'first'})
            assert not process._futuros[command['id']].done()
            await process._despachar({'type': 'response', 'id': command['id'], 'success': True, 'data': {'output': 'final'}})
        process.enviar = send
        result = await process.pedir({'type': 'bash', 'id': 'bash-fixture', 'command': 'fixture'})
        assert result['data']['output'] == 'final'
        assert events[0]['delta'] == 'first'
        assert not process._futuros
    asyncio.run(run())

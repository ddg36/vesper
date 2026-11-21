import asyncio
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from pi.bridge import PiBridge


def test_cancelled_tree_keeps_native_outcome_and_does_not_refresh_history():
    instance = PiBridge(None)
    sent = []

    class Process:
        async def pedir(self, command, **kwargs):
            if command['type'] == 'get_entries':
                return {'success': True, 'data': {'entries': [{'id': 'target'}]}}
            request = json.loads(command['message'].split(' ', 1)[1])
            instance._session_control_result = {
                'requestId': request['requestId'], 'cancelled': True, 'aborted': True}
            return {'success': True}

    async def send(message):
        sent.append(message)

    instance.send = send
    asyncio.run(instance._builtin(Process(), 'tree', 'target --summarize', 901))
    assert len(sent) == 1
    assert sent[0]['data']['texto'] == 'Cambio de rama cancelado; se conserva la posición actual.'
    assert not sent[0]['data'].get('refreshHistory')


def test_cancelled_compaction_is_not_reported_as_success():
    instance = PiBridge(None)
    sent = []

    class Process:
        async def pedir(self, command, **kwargs):
            return {'success': False, 'error': 'Compaction cancelled'}

    async def send(message):
        sent.append(message)

    instance.send = send
    asyncio.run(instance._builtin(Process(), 'compact', '', 901))
    assert sent[-1]['data']['texto'] == 'Compactación cancelada; se conserva el contexto anterior.'
    assert not any(message['data'].get('refreshHistory') for message in sent)

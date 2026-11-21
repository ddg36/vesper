import asyncio
import json
import pathlib
import sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from pi.bridge import PiBridge


def test_oauth_completion_closes_manual_prompt_without_blocking_stdout(monkeypatch):
    instance = PiBridge(None)
    sent, replies = [], []
    class Process:
        async def enviar(self, reply): replies.append(reply)
    async def send(message):
        sent.append(message)
        return True
    monkeypatch.setattr(instance, 'send', send)
    monkeypatch.setattr(instance, '_proceso_actual', lambda: Process())
    async def run():
        await instance._ui_request({'method':'setStatus','statusKey':'aurora-auth-event','statusText':json.dumps({'type':'start','provider':'Fixture'})})
        await asyncio.wait_for(instance.evento_pi({'type':'extension_ui_request','method':'input','id':'manual','title':'Code'}),0.2)
        assert instance._dialog_future is not None
        await instance._ui_request({'method':'setStatus','statusKey':'aurora-auth-event','statusText':'{"type":"end"}'})
        await asyncio.wait_for(instance._auth_dialog_task,0.2)
    asyncio.run(run())
    assert {'type':'dialog_closed','id':'manual'} in sent
    assert replies == [{'type':'extension_ui_response','id':'manual','cancelled':True}]
    assert not instance._auth_active

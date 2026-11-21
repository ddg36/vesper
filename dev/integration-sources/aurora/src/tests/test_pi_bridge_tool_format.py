import pathlib
import sys
import asyncio

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from pi.bridge import PiBridge, _modelo_visible  # noqa: E402


def test_virtual_local_provider_is_hidden_from_ui():
    current = {
        "id": "tiny", "provider": "aurora-local-xml",
        "name": "tiny · Aurora XML", "contextWindow": 4096,
    }
    available = [
        {"id": "tiny", "provider": "llama-cpp", "name": "Tiny local"},
        current,
    ]
    visible = _modelo_visible(current, available)
    assert visible["provider"] == "llama-cpp"
    assert visible["name"] == "Tiny local"
    assert visible["contextWindow"] == 4096


def test_regular_provider_is_unchanged():
    model = {"id": "chatgpt", "provider": "aurora", "name": "Aurora ChatGPT"}
    assert _modelo_visible(model, []) == model


def test_local_setting_reroutes_pi_without_changing_requested_model(monkeypatch):
    import db.auth
    import tool_protocol

    async def user_for_token(_):
        return 9

    async def tool_format(user_id, channel):
        assert (user_id, channel) == (9, 'local')
        return 'xml'

    monkeypatch.setattr(db.auth, 'usuario_id_for_token', user_for_token)
    monkeypatch.setattr(tool_protocol, 'get_tool_format', tool_format)

    class Socket:
        async def send_text(self, _):
            return None

    class Process:
        def __init__(self):
            self.commands = []

        async def pedir(self, command, **_):
            self.commands.append(command)
            if command['type'] == 'get_state':
                return {'success': True, 'data': {'model': {
                    'id': 'tiny', 'provider': 'llama-cpp', 'name': 'Tiny',
                }}}
            if command['type'] == 'get_available_models':
                return {'success': True, 'data': {'models': [{
                    'id': 'tiny', 'provider': 'aurora-local-xml',
                    'name': 'Tiny · Aurora XML',
                }]}}
            if command['type'] == 'set_model':
                return {'success': True}
            raise AssertionError(command)

    bridge = PiBridge(Socket(), aurora_token='token')
    process = Process()
    selected = asyncio.run(bridge._fijar_modelo(process, 'llama-cpp::tiny'))
    assert selected['provider'] == 'aurora-local-xml'
    assert {'type': 'set_model', 'provider': 'aurora-local-xml', 'modelId': 'tiny'} in process.commands

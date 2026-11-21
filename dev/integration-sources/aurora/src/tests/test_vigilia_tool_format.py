import asyncio
import pathlib
import sys
from types import SimpleNamespace

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import tool_protocol  # noqa: E402
from vigilia.router import _continuacion, _vigilia_ejecutar_once  # noqa: E402


def test_xml_continuation_never_requests_json():
    message = _continuacion(False, "xml")
    assert '<tool_call name="name">' in message
    assert '```json' not in message


def test_forced_format_rejects_mismatch_before_execution(monkeypatch):
    async def xml_format(user_id, channel):
        assert (user_id, channel) == (4, 'cloud')
        return 'xml'

    monkeypatch.setattr(tool_protocol, 'get_tool_format', xml_format)
    request = SimpleNamespace(state=SimpleNamespace(usuario_id=4))
    result = asyncio.run(_vigilia_ejecutar_once({
        'tool': 'bash', 'args': {'command': 'this must not run'},
        'toolFormat': 'json',
    }, request))
    assert result['kind'] == 'tool_format_mismatch'
    assert 'no ejecutó' in result['feedback']
    assert '<tool_call name="name">' in result['feedback']

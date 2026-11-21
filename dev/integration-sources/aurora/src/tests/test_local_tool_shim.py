import asyncio
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import llm.cloud_shim as shim  # noqa: E402


TOOLS = [{"type": "function", "function": {
    "name": "write", "description": "Escribe un archivo",
    "parameters": {"type": "object", "properties": {
        "path": {"type": "string"}, "content": {"type": "string"},
    }, "required": ["path", "content"]},
}}]


class _Request:
    def __init__(self, body):
        self.body = body

    async def json(self):
        return self.body


def _response_json(response):
    content = response.content
    if isinstance(content, bytes):
        content = content.decode()
    return json.loads(content) if isinstance(content, str) else content


def test_local_json_text_becomes_native_tool_call(monkeypatch):
    async def turn(*_):
        yield "pensando", '```json\n{"tool":"write","args":{"path":"/x","content":"a\\nb"}}\n```'

    monkeypatch.setattr(shim, "_local_text_turn", turn)
    req = _Request({"model": "llamacpp", "messages": [{"role": "user", "content": "hazlo"}],
                    "tools": TOOLS, "stream": False})
    response = asyncio.run(shim.local_tool_completions.fn(req, "json"))
    payload = _response_json(response)
    message = payload["choices"][0]["message"]
    assert payload["choices"][0]["finish_reason"] == "tool_calls"
    assert message["content"] is None
    assert message["reasoning_content"] == "pensando"
    function = message["tool_calls"][0]["function"]
    assert function["name"] == "write"
    assert json.loads(function["arguments"])["content"] == "a\nb"


def test_local_xml_preserves_multiline_code(monkeypatch):
    async def turn(*_):
        yield "", ('<tool_call name="write"><arguments>'
                   '<arg name="path">/x.js</arg>'
                   '<arg name="content"><![CDATA[function x() {\n  return 1;\n}]]></arg>'
                   '</arguments></tool_call>')

    monkeypatch.setattr(shim, "_local_text_turn", turn)
    req = _Request({"model": "llamacpp", "messages": [{"role": "user", "content": "hazlo"}],
                    "tools": TOOLS, "stream": False})
    payload = _response_json(asyncio.run(shim.local_tool_completions.fn(req, "xml")))
    args = json.loads(payload["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"])
    assert args["content"] == "function x() {\n  return 1;\n}"


def test_sync_virtual_models_is_idempotent_and_keeps_real_provider(monkeypatch, tmp_path):
    path = tmp_path / "models.json"
    original = {"providers": {"llama-cpp": {
        "baseUrl": "http://localhost:8080/v1", "api": "openai-completions",
        "apiKey": "local", "models": [{"id": "tiny", "contextWindow": 4096}],
    }}}
    path.write_text(json.dumps(original), encoding="utf-8")
    monkeypatch.setattr(shim, "_pi_models_path", lambda: path)
    monkeypatch.setenv("AURORA_PORT", "17779")

    shim.sync_pi_models()
    first = path.read_text(encoding="utf-8")
    data = json.loads(first)
    assert data["providers"]["llama-cpp"] == original["providers"]["llama-cpp"]
    assert data["providers"]["aurora-local-json"]["models"][0]["id"] == "tiny"
    assert data["providers"]["aurora-local-json"]["models"][0]["input"] == ["text"]
    assert data["providers"]["aurora-local-json"]["compat"]["supportsDeveloperRole"] is False
    assert data["providers"]["aurora-local-xml"]["baseUrl"].endswith("/aurora-local/xml")
    shim.sync_pi_models()
    assert path.read_text(encoding="utf-8") == first

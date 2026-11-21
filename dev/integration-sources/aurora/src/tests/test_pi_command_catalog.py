import asyncio
import json
import pathlib
import subprocess
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from pi import bridge, config


def test_catalog_covers_installed_pi_native_commands():
    if not config.PI_PACKAGE_DIR:
        pytest.skip('Pi no está instalado')
    source = (config.PI_PACKAGE_DIR / 'dist/core/slash-commands.js').as_uri()
    result = subprocess.run([config.RUNTIME, '--input-type=module', '-e',
                             'const m=await import(process.argv[1]);console.log(JSON.stringify(m.BUILTIN_SLASH_COMMANDS.map(c=>c.name)))',
                             source], capture_output=True, text=True, check=True, timeout=10)
    native = set(json.loads(result.stdout))
    assert native <= set(bridge._BUILTINS), f'Comandos Pi pendientes: {native - set(bridge._BUILTINS)}'


def test_thinking_rejects_unavailable_level_without_mutation(monkeypatch):
    calls, sent = [], []
    class Process:
        async def pedir(self, command):
            calls.append(command)
            return {'success': True, 'data': {'levels': ['low', 'medium']}}
    instance = bridge.PiBridge(None)
    async def send(message):
        sent.append(message)
    monkeypatch.setattr(instance, 'send', send)
    asyncio.run(instance._builtin(Process(), 'thinking', 'xhigh', 1))
    assert calls == [{'type': 'get_available_thinking_levels'}]
    assert 'no disponible' in sent[0]['data']['texto']


def test_reload_does_not_require_using_invalidated_extension_context(monkeypatch):
    class Process:
        async def pedir(self, command, **kwargs):
            assert command['type'] == 'prompt'
            return {'success': True}
    instance = bridge.PiBridge(None)
    assert asyncio.run(instance._control_sesion(Process(), 'reload')) == {}

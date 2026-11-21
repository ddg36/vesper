import asyncio
import json
import pathlib
import subprocess
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from pi import bridge, config
from pi.sesiones import listar_sesiones


def test_native_session_rename_preserves_conversation_and_rejects_unknown_path(monkeypatch, tmp_path):
    if not config.PI_PACKAGE_DIR:
        pytest.skip('Pi no está instalado')
    session_dir = tmp_path / 'sessions'
    script = '''
      const { SessionManager } = await import(process.argv[1]);
      const manager = SessionManager.create(process.argv[2], process.argv[3]);
      manager.appendMessage({role:'user',content:'ASTRA_RENAME_FIXTURE',timestamp:Date.now()});
      manager.appendMessage({role:'assistant',content:[{type:'text',text:'respuesta secundaria ASTRA_BUSQUEDA_INTERNA'}],api:'openai-completions',provider:'fixture',model:'a',usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:'stop',timestamp:Date.now()});
      manager.appendSessionInfo('Before');
      console.log(manager.getSessionFile());
    '''
    result = subprocess.run([config.RUNTIME, '--input-type=module', '-e', script,
                             (config.PI_PACKAGE_DIR / 'dist/core/session-manager.js').as_uri(), str(tmp_path), str(session_dir)],
                            check=True, text=True, capture_output=True, timeout=10)
    path = pathlib.Path(result.stdout.strip())
    before = [json.loads(line) for line in path.read_text().splitlines()]
    monkeypatch.setattr(config, 'CWD', str(tmp_path))
    monkeypatch.setattr(config, 'SESSION_DIR', str(session_dir))
    sessions = asyncio.run(listar_sesiones(rename={'sessionPath': str(path), 'name': '  Astra renamed  '}))
    assert sessions[0]['name'] == 'Astra renamed'
    after = [json.loads(line) for line in path.read_text().splitlines()]
    assert [entry for entry in before if entry['type'] != 'session_info'] == [entry for entry in after if entry['type'] != 'session_info']
    for query in ['"respuesta secundaria"', 're:ASTRA_BUSQUEDA_INTERNA', 'ASTRA_BUSQUEDA_INTERNA']:
        found = asyncio.run(listar_sesiones(search={'query': query, 'sort': 'relevance'}))
        assert [item['path'] for item in found] == [str(path)]
        assert 'allMessagesText' not in found[0]
    assert asyncio.run(listar_sesiones(search={'query': 're:INEXISTENTE', 'sort': 'recent'})) == []
    with pytest.raises(RuntimeError):
        asyncio.run(listar_sesiones(search={'query': 're:[', 'sort': 'relevance'}))
    previous_bytes = path.read_bytes()
    with pytest.raises(RuntimeError, match='no pertenece'):
        asyncio.run(listar_sesiones(rename={'sessionPath': str(tmp_path / 'unknown.jsonl'), 'name': 'No'}))
    assert path.read_bytes() == previous_bytes


def test_rename_rejects_session_busy_in_other_chat(monkeypatch):
    monkeypatch.setattr(bridge, '_cargar_mapa', lambda: {'2': '/busy.jsonl'})
    instance = bridge.PiBridge(None)
    async def run():
        lock = asyncio.Lock()
        monkeypatch.setattr(bridge, '_lock_de', lambda key: lock)
        async with lock:
            with pytest.raises(RuntimeError, match='otro chat'):
                await instance.renombrar_guardada(None, '/busy.jsonl', 'New name', 1)
    asyncio.run(run())

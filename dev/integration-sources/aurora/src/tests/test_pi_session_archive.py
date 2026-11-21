import asyncio
import pathlib
import sys
import pytest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from pi import bridge


def test_archive_is_recoverable_and_blocks_loaded_or_linked_sessions(tmp_path, monkeypatch):
    path = tmp_path / 'fixture.jsonl'
    content = b'{"type":"session","id":"fixture"}\n'
    path.write_bytes(content)
    instance = bridge.PiBridge(None)
    monkeypatch.setattr(bridge, '_procesos', {})
    monkeypatch.setattr(bridge, '_cargar_mapa', lambda: {})
    class Engine:
        vivo = True
        active = str(path)
        async def pedir(self, cmd):
            return {'success': True, 'data': {'sessionFile': self.active}}
    engine = Engine()
    with pytest.raises(RuntimeError, match='cargada'):
        asyncio.run(instance._archivar_sesion(engine, str(path), 1))
    assert path.read_bytes() == content
    engine.active = '/another/session.jsonl'
    monkeypatch.setattr(bridge, '_cargar_mapa', lambda: {'2': str(path)})
    with pytest.raises(RuntimeError, match='vinculada'):
        asyncio.run(instance._archivar_sesion(engine, str(path), 1))
    assert path.read_bytes() == content
    monkeypatch.setattr(bridge, '_cargar_mapa', lambda: {})
    archived = pathlib.Path(asyncio.run(instance._archivar_sesion(engine, str(path), 1)))
    assert not path.exists()
    assert archived.parent.name == '.aurora-trash'
    assert archived.read_bytes() == content


def test_scope_validation():
    from pi.sesiones import listar_sesiones
    with pytest.raises(ValueError, match='Alcance'):
        asyncio.run(listar_sesiones(scope='invalid'))


def test_native_scope_lists_other_workspaces(tmp_path, monkeypatch):
    import subprocess
    from pi import config
    from pi.sesiones import listar_sesiones
    monkeypatch.setenv('PI_CODING_AGENT_DIR', str(tmp_path / 'agent'))
    first, second = tmp_path / 'one', tmp_path / 'two'
    first.mkdir(); second.mkdir()
    script = '''
      const { SessionManager } = await import(process.argv[1]);
      for (const cwd of process.argv.slice(2)) {
        const manager = SessionManager.create(cwd);
        manager.appendMessage({role:'user',content:'scope fixture',timestamp:Date.now()});
        manager.appendMessage({role:'assistant',content:[{type:'text',text:'scope response'}],api:'openai-completions',provider:'fixture',model:'a',usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:'stop',timestamp:Date.now()});
      }
    '''
    subprocess.run([config.RUNTIME, '--input-type=module', '-e', script,
        (config.PI_PACKAGE_DIR / 'dist/core/session-manager.js').as_uri(), str(first), str(second)], check=True, capture_output=True, timeout=10)
    monkeypatch.setattr(config, 'CWD', str(first))
    monkeypatch.setattr(config, 'SESSION_DIR', '')
    current = asyncio.run(listar_sesiones())
    all_sessions = asyncio.run(listar_sesiones(scope='all'))
    assert {s['cwd'] for s in current} == {str(first)}
    assert {s['cwd'] for s in all_sessions} == {str(first), str(second)}
    # Archive only the disposable native fixture, then let Pi list again.
    monkeypatch.setattr(bridge, '_procesos', {})
    monkeypatch.setattr(bridge, '_cargar_mapa', lambda: {})
    class Idle:
        vivo = False
    archived = asyncio.run(bridge.PiBridge(None)._archivar_sesion(Idle(), current[0]['path'], 1))
    assert pathlib.Path(archived).read_bytes()
    assert asyncio.run(listar_sesiones()) == []
    assert {s['cwd'] for s in asyncio.run(listar_sesiones(scope='all'))} == {str(second)}
    from pi.sesiones import restaurar_sesion
    trash = asyncio.run(listar_sesiones(trash=True))
    assert [item['path'] for item in trash] == [archived]
    assert asyncio.run(listar_sesiones(scope='all', trash=True))[0]['path'] == archived
    restored = asyncio.run(restaurar_sesion(archived))
    assert restored == current[0]['path']
    assert asyncio.run(listar_sesiones(trash=True)) == []
    assert len(asyncio.run(listar_sesiones(scope='all'))) == 2
    with pytest.raises(ValueError, match='no está'):
        asyncio.run(restaurar_sesion(restored))
    archived_again = asyncio.run(bridge.PiBridge(None)._archivar_sesion(Idle(), restored, 1))
    pathlib.Path(restored).write_text('keep existing')
    with pytest.raises(ValueError, match='no se sobrescribió'):
        asyncio.run(restaurar_sesion(archived_again))
    assert pathlib.Path(restored).read_text() == 'keep existing'
    assert pathlib.Path(archived_again).is_file()

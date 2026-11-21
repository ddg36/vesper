"""Persistencia cloud: reinicios, repeticiones, árbol y lector real de Pi."""
import json
import os
import pathlib
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from pi import desde_cloud as cloud


@pytest.fixture
def capture(monkeypatch, tmp_path):
    monkeypatch.setattr(cloud, "_MAP_PATH", tmp_path / "map.json")
    monkeypatch.setattr(cloud.config, "SESSION_DIR", str(tmp_path / "sessions"))
    return lambda turns: cloud.capturar("deepseek", "https://chat.deepseek.com/a/chat/s/test", turns)


def entries(result):
    return [json.loads(line) for line in pathlib.Path(result["path"]).read_text().splitlines()]


def test_restart_and_repeated_text(capture):
    turns = [{"role": "user", "content": "hola"}, {"role": "assistant", "content": "hola"}]
    first = capture(turns)
    assert first["nuevos"] == 2
    assert capture(turns)["nuevos"] == 0
    assert capture(turns * 2)["nuevos"] == 2
    assert capture(turns * 2)["nuevos"] == 0
    code = "from pi.desde_cloud import _clave; print(_clave({'role':'user','content':'hola'}))"
    keys = [subprocess.check_output([sys.executable, "-c", code], env={
        **os.environ, "PYTHONPATH": str(pathlib.Path(__file__).resolve().parents[1]),
        "PYTHONHASHSEED": seed,
    }, text=True).strip() for seed in ("1", "2")]
    assert keys[0] == keys[1]


def test_roles_can_share_provider_id(capture):
    turns = [{"role": role, "content": "hola", "turnId": "1"} for role in ("user", "assistant")]
    assert capture(turns)["nuevos"] == 2
    assert capture(turns)["nuevos"] == 0
    assert capture(turns + [{"role": "user", "content": "hola", "turnId": "2"}])["nuevos"] == 1


def test_thinking_and_pi_assistant_schema(capture):
    result = capture([{"role": "assistant", "content": "[thinking]razón[/thinking]\nrespuesta"}])
    msg = next(e["message"] for e in entries(result) if e["type"] == "message")
    assert msg["content"][0]["thinking"] == "razón"
    assert msg["provider"] == "auroracloud"
    assert msg["model"] == "deepseek"
    assert msg["api"] == "openai-completions"
    assert msg["stopReason"] == "stop"
    assert msg["usage"]["cost"]["total"] == 0
    assert cloud._limpiar(cloud._limpiar([{"role": "assistant", "thinking": "razón", "content": ""}]))[0]["thinking"] == "razón"


def test_stale_index_uses_actual_file_tip(capture):
    turns = [{"role": "user", "content": "uno", "turnId": "1"}]
    first = capture(turns)
    stale = cloud._MAP_PATH.read_text()
    second = capture(turns + [{"role": "assistant", "content": "dos", "turnId": "2"}])
    tip = entries(second)[-1]["id"]
    cloud._MAP_PATH.write_text(stale)
    result = capture(turns + [{"role": "assistant", "content": "dos", "turnId": "2"},
                              {"role": "user", "content": "tres", "turnId": "3"}])
    assert result["nuevos"] == 1
    assert result["path"] == first["path"]
    assert entries(result)[-1]["parentId"] == tip


def test_legacy_hash_index_is_recovered_from_file(capture):
    turns = [{"role": "user", "content": "uno", "turnId": "1"}]
    result = capture(turns)
    old = entries(result)
    for entry in old:
        entry.pop("auroraCloud", None)
    pathlib.Path(result["path"]).write_text("".join(json.dumps(e) + "\n" for e in old))
    mapping = cloud._load_map()
    reg = next(iter(mapping.values()))
    reg.pop("key_version")
    reg["claves"] = ["c:old-random-hash:3"]
    cloud._save_map(mapping)
    assert capture(turns)["nuevos"] == 0
    assert capture(turns)["nuevos"] == 0
    assert capture(turns + [{"role": "user", "content": "uno", "turnId": "2"}])["nuevos"] == 1


def test_concurrent_captures_share_one_session(capture):
    turns = [{"role": "user", "content": "hola"}]
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: capture(turns), range(8)))
    assert len({r["path"] for r in results}) == 1
    assert sum(r["nuevos"] for r in results) == 1


def test_corrupt_session_is_not_appended(capture):
    result = capture([{"role": "user", "content": "hola"}])
    path = pathlib.Path(result["path"])
    damaged = path.read_text() + '{"type":'
    path.write_text(damaged)
    assert capture([{"role": "user", "content": "otra"}])["ok"] is False
    assert path.read_text() == damaged


def test_real_pi_reads_forks_and_compacts_import(capture):
    package = cloud.config.PI_PACKAGE_DIR
    if not package or not shutil.which("node"):
        pytest.skip("Requiere Pi instalado y Node")
    result = capture([{"role": "user", "content": "hola"},
                      {"role": "assistant", "content": "[thinking]razón[/thinking]\nrespuesta"},
                      {"role": "user", "content": "siguiente"}])
    script = r'''
const {SessionManager} = await import(process.argv[1]);
const sm = SessionManager.open(process.argv[2]);
const context = sm.buildSessionContext();
if (context.messages.length !== 3) throw Error('Lost messages');
if (context.messages[1].content[0].thinking !== 'razón') throw Error('Lost thinking');
if (context.messages[1].usage.cost.total !== 0) throw Error('Invalid usage');
const messages = sm.getEntries().filter(e => e.type === 'message');
const fork = sm.createBranchedSession(messages[1].id);
const branch = SessionManager.open(fork);
if (branch.buildSessionContext().messages.length !== 2) throw Error('Invalid fork');
// Comprueba estructura nativa, sin pedir un resumen al proveedor.
SessionManager.open(process.argv[2]).appendCompaction('Resumen de prueba', messages[2].id, 100);
const compacted = SessionManager.open(process.argv[2]).buildSessionContext();
if (!compacted.messages.some(m => m.role === 'compactionSummary')) throw Error('Missing summary');
console.log('PI_SESSION_COMPATIBLE');
'''
    output = subprocess.check_output(["node", "--input-type=module", "-e", script,
        (package / "dist/core/session-manager.js").as_uri(), result["path"]], text=True)
    assert "PI_SESSION_COMPATIBLE" in output

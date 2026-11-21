"""Regresión: browser.read devuelve contenido útil sin duplicar JSON en MCP."""
import asyncio
import json
import sys
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import builtin

SNAP = {
    "titulo": "Manual y controles",
    "url": "https://ejemplo.test/manual",
    "firma": "safekey-180",
    "texto": "Introducción\nInstrucciones principales.\nEjemplo de código.",
    "elementos": [],
}
for i in range(180):
    SNAP["elementos"].append({
        "idx": i, "ref": f"e-{i}", "nodeId": f"node-{i}", "role": "link",
        "texto": f"Enlace {i}", "href": f"https://ejemplo.test/{i}",
        "zona": "navegacion" if i < 90 else "principal",
        "bbox": {"x": i, "y": 10, "width": 200, "height": 20},
        "riesgoso": False,
    })
SNAP["elementos"][105].update({"role": "textbox", "campo": True, "texto": "Buscar"})
SNAP["elementos"][118].update({"role": "button", "riesgoso": True,
                               "texto": "Enviar formulario"})


async def main():
    texto = builtin._formatear_snapshot(SNAP)
    assert "Instrucciones principales." in texto
    assert "[105|e-105] textbox: Buscar" in texto
    assert "[118|e-118] button: Enviar formulario" in texto
    assert "!CONFIRMAR" in texto
    assert "mode=full" in texto
    assert len(texto) < 7000, len(texto)
    assert texto.count("Enlace ") <= 50
    assert "[0|e-0]" in texto, "navigation must remain accessible"
    assert "[90|e-90]" in texto, "main content must win over navigation"
    full = builtin._formatear_snapshot(SNAP, "full")
    assert "controls_offset=40" in full
    full_tail = builtin._formatear_snapshot(SNAP, "full", {"controls_offset": 160})
    assert "[179|e-179]" in full_tail
    assert len(full) > len(texto) or len(full_tail) > 0
    content = builtin._formatear_snapshot(SNAP, "content")
    assert content.count("Enlace ") <= 18
    long = dict(SNAP, texto="A" * 26000)
    p1 = builtin._formatear_snapshot(long, "content", {"offset": 0, "tab_id": 10})
    p2 = builtin._formatear_snapshot(long, "content", {"offset": 8500, "tab_id": 10})
    assert "offset=8500" in p1 and "A" * 500 in p2
    assert len(p1) < 19000 and len(p2) < 19000
    assert "[0|e-0]" not in content

    async def fake_ext(*_args, **_kwargs):
        return SNAP
    with patch.object(builtin, "ext_cmd", new=fake_ext), patch.object(
            builtin, "_duenio_workspace", return_value="test"):
        result = await builtin.browser_read({"tab_id": 10}, {"instancia": "test"})
        assert result["ok"], result
        assert "data" not in result, "MCP would echo the complete raw snapshot"
        assert "bbox" not in result["text"]
        assert len(result["text"]) < 7000
        assert "[105|e-105]" in result["text"]
        from mcp import protocol
        with patch.object(protocol, "run_tool", return_value=result), patch.object(
                protocol, "get_tool", return_value=SimpleNamespace(requires_approval=False)):
            rpc = await protocol.execute_registered_tool(
                "aurora.browser.read", {"tab_id": 10}, None, "test")
        assert len(rpc["content"]) == 1, "MCP must not reprint the raw DOM as JSON"
        assert rpc["content"][0]["text"] == result["text"]
        async def old_extension(*_args, **_kwargs):
            return {**SNAP, "elementos": [{"idx": 0, "ref": "legacy"}]}
        with patch.object(builtin, "ext_cmd", new=old_extension):
            stale = await builtin.browser_read({"tab_id": 10}, {"instancia": "test"})
            assert not stale["ok"] and "Recargá" in stale["error"]
        invalid = await builtin.browser_read({"tab_id": 10, "mode": "other"},
                                             {"instancia": "test"})
        assert not invalid["ok"]
    raw = len(json.dumps(SNAP, ensure_ascii=False))
    print("BROWSER_READ_COMPACT_NO_DUPLICATE_OK",
          f"compact_chars={len(texto)}", f"raw_snapshot_chars={raw}",
          f"saved={1-len(texto)/raw:.1%}")


if __name__ == "__main__":
    asyncio.run(main())

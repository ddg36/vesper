import asyncio

import vigilia
import vigilia.debug_capture as debug_capture
import tools.builtin as builtin
from tools.registry import list_tools


async def main() -> None:
    # dominio_de: extrae el host, ignora protocolo/ruta/query.
    assert debug_capture.dominio_de("https://github.com/anthropics/claude") == "github.com"
    assert debug_capture.dominio_de("https://Sub.Example.COM:8080/path?x=1") == "sub.example.com"
    assert debug_capture.dominio_de("") == ""
    assert debug_capture.dominio_de("not a url") == ""

    tab_id = 999001

    # Buffer vacío al empezar.
    assert await debug_capture.hay_buffer(tab_id) is False
    assert await debug_capture.leer_console(tab_id) == []
    assert await debug_capture.leer_network(tab_id) == []

    # append_console / leer_console: round-trip simple.
    await debug_capture.append_console(tab_id, [
        {"type": "log", "text": "hola", "timestamp": 1},
        {"type": "error", "text": "boom", "timestamp": 2},
    ])
    assert await debug_capture.hay_buffer(tab_id) is True
    entries = await debug_capture.leer_console(tab_id)
    assert [e["text"] for e in entries] == ["hola", "boom"], entries

    # append_network / leer_network: independiente del buffer de consola.
    await debug_capture.append_network(tab_id, [
        {"method": "GET", "url": "https://example.com/", "status": 200},
    ])
    net_entries = await debug_capture.leer_network(tab_id)
    assert len(net_entries) == 1 and net_entries[0]["status"] == 200, net_entries
    # El buffer de consola no se tocó al escribir en el de red.
    assert len(await debug_capture.leer_console(tab_id)) == 2

    # limit en leer_console recorta desde el final (los más recientes).
    limited = await debug_capture.leer_console(tab_id, limit=1)
    assert limited == [entries[-1]], limited

    # Un solo append nunca agrega más de 100 entradas, aunque se le pasen más
    # (protege contra un push individual desmedido).
    exceso = [{"type": "log", "text": f"x{i}", "timestamp": i} for i in range(150)]
    await debug_capture.limpiar(tab_id)
    await debug_capture.append_console(tab_id, exceso)
    assert len(await debug_capture.leer_console(tab_id, limit=1000)) == 100

    # El cap _DEBUG_MAX_ENTRIES se respeta entre múltiples appends — no crece
    # sin límite (la extensión igualmente empuja en lotes chicos, ver
    # FLUSH_MAX en background/debug-capture.js).
    await debug_capture.limpiar(tab_id)
    total_a_mandar = debug_capture._DEBUG_MAX_ENTRIES + 50
    enviados = 0
    while enviados < total_a_mandar:
        lote = min(80, total_a_mandar - enviados)
        await debug_capture.append_console(tab_id, [
            {"type": "log", "text": f"n{enviados + i}", "timestamp": enviados + i} for i in range(lote)
        ])
        enviados += lote
    todas = await debug_capture.leer_console(tab_id, limit=debug_capture._DEBUG_MAX_ENTRIES + 100)
    assert len(todas) == debug_capture._DEBUG_MAX_ENTRIES, len(todas)
    assert todas[-1]["text"] == f"n{total_a_mandar - 1}", todas[-1]

    # limpiar vacía ambos buffers de esa pestaña.
    await debug_capture.limpiar(tab_id)
    assert await debug_capture.hay_buffer(tab_id) is False
    assert await debug_capture.leer_console(tab_id) == []
    assert await debug_capture.leer_network(tab_id) == []

    # entries no-dict o vacías no rompen nada y no se guardan.
    await debug_capture.append_console(tab_id, [])
    await debug_capture.append_console(tab_id, ["no soy un dict"])  # type: ignore[list-item]
    assert await debug_capture.hay_buffer(tab_id) is False

    # Rutas de push (extensión -> backend) registradas y funcionando vía .fn()
    # directo, mismo patrón que test-vigilia-varias-tools-cancel.py.
    assert any(
        getattr(route, "paths", set()) == {"/vigilia/debug/console/append"}
        for route in vigilia.VIGILIA_ROUTES
    ), "debug console append route must be registered"
    assert any(
        getattr(route, "paths", set()) == {"/vigilia/debug/network/append"}
        for route in vigilia.VIGILIA_ROUTES
    ), "debug network append route must be registered"

    resultado = await debug_capture.vigilia_debug_console_append.fn({
        "tabId": tab_id, "entries": [{"type": "log", "text": "via ruta", "timestamp": 3}],
    })
    assert resultado == {"ok": True}, resultado
    assert (await debug_capture.leer_console(tab_id))[0]["text"] == "via ruta"

    invalida = await debug_capture.vigilia_debug_console_append.fn({"tabId": "no-es-int", "entries": []})
    assert invalida == {"ok": False, "error": "invalid_request"}, invalida

    await debug_capture.limpiar(tab_id)

    # Tools aurora.debug.* registradas con el schema esperado.
    builtin.register_builtin_tools()
    nombres = {t["name"] for t in list_tools()}
    for esperado in ("aurora.debug.console", "aurora.debug.network", "aurora.debug.consent"):
        assert esperado in nombres, f"falta registrar {esperado}"

    consent_tool = next(t for t in list_tools() if t["name"] == "aurora.debug.consent")
    assert set(consent_tool["input_schema"]["required"]) == {"domain", "allow"}, consent_tool

    print("VIGILIA_DEBUG_CAPTURE_OK")


if __name__ == "__main__":
    asyncio.run(main())

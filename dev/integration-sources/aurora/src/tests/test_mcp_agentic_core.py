"""Pruebas sin pytest para MCP: contratos, aislamiento, planificador y cancelacion."""
import asyncio
import sys
from unittest.mock import AsyncMock, patch

sys.path.insert(0, "src")
from mcp import protocol, router
from mcp.scheduler import ToolScheduler, MCPBusy, MCPRequestCancelled


async def run():
    sched = ToolScheduler()
    started = []
    async def work(name, delay):
        started.append(name)
        await asyncio.sleep(delay)
        return name

    # Una tool de proceso lenta no debe bloquear lecturas de otro agente.
    heavy = asyncio.create_task(sched.submit("agent-A", "1", "bash", lambda: work("heavy", .22)))
    await asyncio.sleep(.025)
    fast = await asyncio.wait_for(sched.submit("agent-B", "1", "read",
                                              lambda: work("fast", .01)), .11)
    assert fast == "fast", fast
    assert not heavy.done(), "read must not wait for bash"
    await heavy

    # Cancelacion solo por cliente + id; otras llamadas siguen.
    hold = asyncio.create_task(sched.submit("A", "7", "bash", lambda: work("cancel", 2)))
    await asyncio.sleep(.02)
    assert not sched.cancel("B", "7"), "cross-agent cancellation"
    assert sched.cancel("A", "7")
    try:
        await hold
        raise AssertionError("cancel should be visible to the client")
    except MCPRequestCancelled:
        pass
    await asyncio.sleep(.03)
    assert sched.stats()["active"] == 0, sched.stats()

    # Dos agentes no deben escribir simultaneamente el mismo archivo.
    writes = ToolScheduler()
    order = []
    async def modify(marker, wait):
        order.append("start:" + marker)
        await asyncio.sleep(wait)
        order.append("end:" + marker)
        return marker
    first = asyncio.create_task(writes.submit("writer-1", "1", "write",
            lambda: modify("one", .13), arguments={"path":"same-file.txt"}))
    await asyncio.sleep(.015)
    second = asyncio.create_task(writes.submit("writer-2", "2", "edit",
            lambda: modify("two", .01), arguments={"path":"same-file.txt"}))
    await asyncio.gather(first, second)
    assert order == ["start:one","end:one","start:two","end:two"], order
    assert ToolScheduler.classify("aurora.browser.read") == "browser"

    # Limite real de cola, sin crear infinitas tareas de ejecucion.
    limited = ToolScheduler()
    limited.GLOBAL = 1
    limited.PER_AGENT = 1
    limited.QUEUE_LIMIT = 2
    limited.PER_AGENT_QUEUE = 2
    stuck = [asyncio.create_task(limited.submit("agent", str(i), "bash",
                   lambda: asyncio.sleep(3))) for i in range(3)]
    await asyncio.sleep(.02)
    try:
        await limited.submit("agent", "overflow", "bash", lambda: asyncio.sleep(0))
        raise AssertionError("unbounded queue")
    except MCPBusy:
        pass
    for index in range(3):
        limited.cancel("agent", str(index))
    await asyncio.gather(*stuck, return_exceptions=True)
    await asyncio.sleep(.02)
    assert limited.stats()["active"] == 0

    # Solo son llamables tools anunciadas; no bypass del registry interno.
    with patch("pi_tools.execute", new=AsyncMock(return_value={"output": "ok", "is_error": False})):
        response = await protocol.handle_rpc({"jsonrpc":"2.0", "id":4, "method":"tools/call",
              "params":{"name":"read","arguments":{"path":"x"}}}, client_id="A", strict=True)
        assert response["result"]["isError"] is False, response

    bad = await protocol.handle_rpc({"jsonrpc":"2.0","id":9,"method":"tools/call",
            "params":{"name":"definitely_not_a_tool"}}, client_id="A", strict=True)
    assert bad["error"]["code"] == -32602, bad
    assert await protocol.handle_rpc({"jsonrpc":"2.0","method":"notifications/initialized"},
                                      client_id="A", strict=True) is None
    assert await protocol.handle_rpc({"jsonrpc":"2.0","method":"notifications/cancelled",
            "params":{"requestId":7}}, client_id="B", strict=True) is None
    # Una aprobación de bash de un agente no ocupa slots; otro sigue leyendo.
    async def ask_forever(*_args, **_kw):
        await asyncio.sleep(3)
        return True
    with patch.object(protocol, "request_approval", new=ask_forever), patch(
            "pi_tools.execute", new=AsyncMock(return_value={"output":"ok","is_error":False})):
        pending = asyncio.create_task(protocol.handle_rpc(
            {"jsonrpc":"2.0","id":91,"method":"tools/call",
             "params":{"name":"bash","arguments":{"command":"echo x"}}},
             client_id="approval-agent", strict=True))
        await asyncio.sleep(.025)
        read = await asyncio.wait_for(protocol.handle_rpc(
            {"jsonrpc":"2.0","id":92,"method":"tools/call",
             "params":{"name":"read","arguments":{"path":"safe"}}},
             client_id="reader-agent", strict=True), .15)
        assert read["result"]["isError"] is False
        await protocol.handle_rpc({"jsonrpc":"2.0","method":"notifications/cancelled",
              "params":{"requestId":91}}, client_id="approval-agent", strict=True)
        result = await asyncio.wait_for(pending, .2)
        assert result["error"]["code"] == -32800, result
    print("MCP_APPROVAL_NONBLOCKING_OK")

    print("MCP_CONCURRENCY_CANCEL_ISOLATION_OK")


def check_http():
    from litestar import Litestar
    from litestar.testing import TestClient
    app = Litestar(route_handlers=[router.mcp_streamable, router.mcp_terminate])
    with TestClient(app) as client:
        params = {"jsonrpc":"2.0", "id":1,"method":"initialize","params":{
            "protocolVersion":"2025-11-25", "capabilities":{},
            "clientInfo":{"name":"audit","version":"1"}}}
        init = client.post("/mcp", json=params)
        assert init.status_code == 200, (init.status_code,init.text)
        session = init.headers.get("mcp-session-id")
        assert session, init.headers
        assert init.json()["result"]["protocolVersion"] == "2025-11-25"
        assert client.post("/mcp", json={"jsonrpc":"2.0","id":2,"method":"ping"}).status_code == 404
        h = {"Mcp-Session-Id":session}
        ping = client.post("/mcp", headers=h,
            json={"jsonrpc":"2.0","id":2,"method":"ping"})
        assert ping.status_code == 200, (ping.status_code, ping.text)
        note = client.post("/mcp", headers=h,
            json={"jsonrpc":"2.0","method":"notifications/initialized"})
        assert note.status_code == 202, (note.status_code, note.text)
        batch = client.post("/mcp", headers=h, json=[{"jsonrpc":"2.0","id":3,"method":"ping"}])
        assert batch.status_code == 400, batch.text
        assert client.delete("/mcp", headers=h).status_code == 204
        assert client.post("/mcp", headers=h,
               json={"jsonrpc":"2.0","id":4,"method":"ping"}).status_code == 404
        print("MCP_HTTP_SESSION_TRANSPORT_OK")


if __name__ == "__main__":
    asyncio.run(run())
    check_http()

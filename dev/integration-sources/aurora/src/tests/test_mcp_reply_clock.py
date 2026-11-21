"""El reloj MCP marca la salida, no confunde final de tool con respuesta."""
import asyncio
import sys
from datetime import datetime
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from litestar import Litestar
from litestar.testing import TestClient
from mcp import protocol, router
from scripts.aurora_mcp_stdio import stamp_stdio_reply_time


async def check_distinct_instants():
    async def slow_tool(*_args, **_kwargs):
        await asyncio.sleep(.025)
        return {"output": "resultado intacto", "is_error": False}

    request = {"jsonrpc": "2.0", "id": 33, "method": "tools/call",
               "params": {"name": "read", "arguments": {"path": "test.txt"}}}
    with patch("pi_tools.execute", new=AsyncMock(side_effect=slow_tool)):
        result = await protocol.handle_rpc(request, client_id="time-test")
    timing = result["result"]["_meta"]["aurora/timing"]
    assert "responseReturnedAt" not in timing, timing
    assert "processingFinishedAt" in timing, timing
    assert timing["processingElapsedMs"] >= 1, timing
    assert result["result"]["content"] == [{"type": "text", "text": "resultado intacto"}]

    await asyncio.sleep(.05)
    http = protocol.stamp_tool_reply(request, result)
    http_timing = http["result"]["_meta"]["aurora/timing"]
    assert (datetime.fromisoformat(http_timing["responseReturnedAt"])
            >= datetime.fromisoformat(http_timing["processingFinishedAt"]).replace(microsecond=0))
    http_time = http_timing["responseReturnedAt"]
    assert http["result"]["content"] == [{"type": "text", "text": "resultado intacto"}]

    await asyncio.sleep(.05)
    stdio = stamp_stdio_reply_time(http)
    stdio_timing = stdio["result"]["_meta"]["aurora/timing"]
    assert datetime.fromisoformat(stdio_timing["responseReturnedAt"]) >= datetime.fromisoformat(http_time)
    assert len(stdio["result"]["content"]) == 1, "el reloj pertenece a _meta"
    assert stdio["result"]["content"][0]["text"] == "resultado intacto"
    assert protocol.stamp_tool_reply({"method": "ping"}, {"result": {}}) == {"result": {}}
    print("MCP_DISTINCT_PROCESSING_AND_RETURN_TIMES_OK")


def check_http_endpoint():
    app = Litestar(route_handlers=[router.mcp_rpc])
    with TestClient(app) as client:
        payload = {"jsonrpc": "2.0", "id": 34, "method": "tools/call",
                   "params": {"name": "read", "arguments": {"path": "x"}}}
        with patch("pi_tools.execute", new=AsyncMock(return_value={
            "output": "respuesta HTTP", "is_error": False
        })):
            response = client.post("/mcp/rpc", json=payload)
        assert response.status_code == 200, response.text
        data = response.json()["result"]
        assert data["content"][0]["text"] == "respuesta HTTP"
        assert len(data["content"]) == 1
        assert "responseReturnedAt" in data["_meta"]["aurora/timing"]
        ping = client.post("/mcp/rpc", json={"jsonrpc":"2.0","id":1,"method":"ping"})
        assert ping.json()["result"] == {}
    print("MCP_HTTP_SEND_TIMESTAMP_OK")


if __name__ == "__main__":
    asyncio.run(check_distinct_instants())
    check_http_endpoint()

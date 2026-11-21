"""MCP Streamable HTTP version headers, sessions, and atomic persistence."""
import asyncio
import json
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from litestar import Litestar
from litestar.testing import TestClient
from mcp import router

INIT = {"jsonrpc":"2.0","id":1,"method":"initialize",
        "params":{"protocolVersion":"2025-11-25","capabilities":{},
                  "clientInfo":{"name":"contract-test","version":"1"}}}


def main():
    with tempfile.TemporaryDirectory() as temp, patch.object(
            router, "_SESSION_FILE", Path(temp)/"sessions.json"), patch.object(
            router, "_SESSIONS", {}):
        app = Litestar(route_handlers=[router.mcp_streamable,router.mcp_terminate])
        with TestClient(app) as client:
            invalid=client.post("/mcp",json=INIT,
                headers={"MCP-Protocol-Version":"junk","Accept":"application/json, text/event-stream"})
            assert invalid.status_code==400, (invalid.status_code,invalid.text)
            wrong=client.post("/mcp",json=INIT,headers={"Accept":"application/xml"})
            assert wrong.status_code==406, (wrong.status_code,wrong.text)
            bad_origin=client.post("/mcp",json=INIT,headers={"Origin":"http://evil.example"})
            assert bad_origin.status_code==403, (bad_origin.status_code,bad_origin.text)
            proper={"Accept":"application/json, text/event-stream",
                    "MCP-Protocol-Version":"2025-11-25"}
            created=client.post("/mcp",json=INIT,headers=proper)
            assert created.status_code==200, (created.status_code,created.text)
            sid=created.headers["mcp-session-id"]
            valid=client.post("/mcp",json={"jsonrpc":"2.0","id":2,"method":"ping"},
                headers={**proper,"Mcp-Session-Id":sid})
            assert valid.status_code==200 and valid.json()["result"]=={}
            bad_version=client.post("/mcp",json={"jsonrpc":"2.0","id":3,"method":"ping"},
                headers={**proper,"Mcp-Session-Id":sid,"MCP-Protocol-Version":"2020-01-01"})
            assert bad_version.status_code==400
            saved=json.loads((Path(temp)/"sessions.json").read_text(encoding="utf8"))
            assert sid in saved, "session persistence corrupted"
            assert not list(Path(temp).glob("*.tmp")), "atomic tmp file left behind"
            ended=client.delete("/mcp",headers={"Mcp-Session-Id":sid})
            assert ended.status_code==204
            saved=json.loads((Path(temp)/"sessions.json").read_text(encoding="utf8"))
            assert sid not in saved
    print("MCP_HTTP_VERSION_ORIGIN_ACCEPT_AND_ATOMIC_SESSIONS_OK")




async def check_retryable_overload():
    from unittest.mock import AsyncMock
    from mcp import protocol
    from mcp.scheduler import MCPBusy
    msg = {"jsonrpc":"2.0","id":20,"method":"tools/call",
           "params":{"name":"read","arguments":{"path":"file.txt"}}}
    with patch.object(protocol.scheduler,"submit",
                      new=AsyncMock(side_effect=MCPBusy("MCP queue full"))):
        result=await protocol.handle_rpc(msg,client_id="test-retryable",strict=True)
        assert result["error"]["code"] == -32002, result
        assert result["error"]["data"] == {"retryable":True,"retryAfterMs":1000}, result
    with patch.object(protocol.scheduler,"submit",
              new=AsyncMock(side_effect=MCPBusy("duplicate request",
                  retryable=False,retry_after_ms=0))):
        result=await protocol.handle_rpc(msg,client_id="test-nonretry",strict=True)
        assert result["error"]["data"] == {"retryable":False,"retryAfterMs":0}, result
    print("MCP_OVERLOAD_RETRY_METADATA_OK")


if __name__=="__main__":
    main()
    asyncio.run(check_retryable_overload())

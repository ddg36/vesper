"""Intentional fail-first MCP fingerprint stress without real tool calls."""
import asyncio
import json
from pathlib import Path
import sys
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"src"))
from mcp import protocol

async def main():
    gate=asyncio.Event()
    async def fake_execute(*args,**kwargs):
        await gate.wait()
        return {"output":"ok","is_error":False}
    shared="S"*1048576
    with patch("pi_tools.execute",new=fake_execute):
        pending=[asyncio.create_task(protocol.handle_rpc(
            {"jsonrpc":"2.0","id":i+1,"method":"tools/call",
             "params":{"name":"read","arguments":{"path":f"synthetic-{i}",
                        "opaque_synthetic":shared}}},
            client_id="adversarial-fingerprint",strict=True))
                 for i in range(12)]
        try:
            await asyncio.sleep(.12)
            keys=[len(key) for group in protocol._ACTIVE_WIRE.values() for key in group]
            print(json.dumps({"case":"12x_1MiB_inflight_fingerprints",
                "inflight":len(keys),"largest_fingerprint_chars":max(keys) if keys else 0,
                "retained_fingerprint_mb":round(sum(keys)/1048576,2)}),flush=True)
            assert len(keys)==12,("INFLIGHT_NOT_REGISTERED",len(keys))
            assert max(keys)<=128,"UNBOUNDED_INFLIGHT_FINGERPRINT_MEMORY"
        finally:
            gate.set()
            replies=await asyncio.wait_for(asyncio.gather(*pending),timeout=4)
        assert all("result" in r for r in replies)
    assert not protocol._ACTIVE_WIRE and not protocol._ACTIVE_CALLS
    print("MCP_FINGERPRINT_STRESS_OK",flush=True)

if __name__=="__main__":
    asyncio.run(main())

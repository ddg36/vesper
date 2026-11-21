"""Prueba real de cancelación MCP -> Pi bash -> respuesta JSON-RPC.

Servidor aislado puerto 7791. Ejecuta un sleep inocuo de 8 segundos,
cancela después de 2.5 s y exige resultado de cancelación antes del plazo.
"""
import asyncio
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import httpx

ROOT=Path(__file__).resolve().parents[1]
TOKEN=(ROOT/".aurora-state/config/service-token.txt").read_text().strip()
BASE="http://127.0.0.1:7791"

async def main():
    server=subprocess.Popen([sys.executable,"-m","uvicorn","scripts.mcp_test_app:app",
         "--host","127.0.0.1","--port","7791","--log-level","error"],
         cwd=str(ROOT),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        async with httpx.AsyncClient(timeout=30,trust_env=False,
          headers={"Authorization":"Bearer "+TOKEN,
                   "Accept":"application/json, text/event-stream",
                   "MCP-Protocol-Version":"2025-11-25"}) as http:
            for _ in range(60):
                try:
                    resp=await http.get(BASE+"/mcp/status")
                    if resp.status_code==200:break
                except httpx.HTTPError:pass
                await asyncio.sleep(.2)
            else:raise RuntimeError("isolated MCP server not ready")
            initialized=await http.post(BASE+"/mcp",json={"jsonrpc":"2.0","id":1,
                 "method":"initialize","params":{"protocolVersion":"2025-11-25",
                 "clientInfo":{"name":"mcp-cancel-e2e","version":"1"},"capabilities":{}}})
            initialized.raise_for_status()
            h={"Mcp-Session-Id":initialized.headers["mcp-session-id"]}
            started=time.perf_counter()
            running=asyncio.create_task(http.post(BASE+"/mcp",headers=h,json={
                "jsonrpc":"2.0","id":22,"method":"tools/call",
                "params":{"name":"bash","arguments":{"command":"sleep 8","timeout":12}}}))
            await asyncio.sleep(2.5)
            cancellation=await http.post(BASE+"/mcp",headers=h,
                 json={"jsonrpc":"2.0","method":"notifications/cancelled",
                      "params":{"requestId":22,"reason":"integration test"}})
            result=await asyncio.wait_for(running,timeout=8)
            elapsed=round(time.perf_counter()-started,2)
            parsed=result.json()
            print("CANCEL_NOTIFICATION_HTTP",cancellation.status_code)
            print("CANCELLED_TOOL_RESPONSE",json.dumps(parsed,ensure_ascii=False)[:400])
            print("CANCELLATION_DURATION_S",elapsed)
            assert cancellation.status_code==202
            assert parsed.get("error",{}).get("code")==-32800,parsed
            assert elapsed<8,elapsed
            ping=await http.post(BASE+"/mcp",headers=h,json={"jsonrpc":"2.0","id":23,"method":"ping"})
            assert ping.json().get("result")=={}
            print("MCP_REAL_BASH_CANCEL_AND_PING_OK")
            await http.delete(BASE+"/mcp",headers=h)
    finally:
        server.terminate()
        try:server.wait(timeout=6)
        except subprocess.TimeoutExpired:server.kill()


if __name__=="__main__":
    asyncio.run(main())

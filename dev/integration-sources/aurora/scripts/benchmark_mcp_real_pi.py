"""Carga MCP real contra Aurora aislada, sin modificar el servidor del usuario.

Arranca puerto 7790, 10 clientes con sesiones propias, 20 lecturas Pi reales.
"""
import asyncio
from collections import Counter
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys
import time
import urllib.request
import urllib.error
import httpx

ROOT = Path(__file__).resolve().parents[1]
PYTHON = sys.executable
BASE = "http://127.0.0.1:7790"
AUTH = (ROOT / ".aurora-state/config/service-token.txt").read_text().strip()


async def main():
    environment = os.environ.copy()
    server = subprocess.Popen([PYTHON,"-m","uvicorn","scripts.mcp_test_app:app","--host","127.0.0.1",
            "--port","7790","--log-level","error"],cwd=str(ROOT),env=environment,
             stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    try:
        for _ in range(80):
            try:
                request = urllib.request.Request(BASE+"/mcp/status",headers={"Authorization":"Bearer "+AUTH})
                with urllib.request.urlopen(request,timeout=.5) as response:
                    if response.status == 200: break
            except Exception:
                await asyncio.sleep(.2)
        else:
            raise RuntimeError("test server not ready; " + (server.stderr.read().decode()[-900:] if server.poll() is not None else ""))
        async with httpx.AsyncClient(timeout=60,headers={"Authorization":"Bearer "+AUTH,
                "Accept":"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25"},
                trust_env=False) as http:
            async def connect(i):
                result = await http.post(BASE+"/mcp",json={"jsonrpc":"2.0","id":100,
                        "method":"initialize","params":{"protocolVersion":"2025-11-25",
                        "clientInfo":{"name":f"real-pi-{i}","version":"1"},"capabilities":{}}})
                result.raise_for_status()
                return result.headers["mcp-session-id"]
            connections=await asyncio.gather(*(connect(i) for i in range(10)))
            # Separate cold Pi host startup from steady-state concurrency.
            # Production Aurora warms Pi asynchronously at server startup.
            cold_start = time.perf_counter()
            warmup_response = await http.post(BASE+"/mcp", headers={"Mcp-Session-Id":connections[0]},
                json={"jsonrpc":"2.0","id":900,"method":"tools/call","params":{
                    "name":"read","arguments":{"path":"src/mcp/protocol.py","limit":1}}})
            cold_start_ms = round((time.perf_counter()-cold_start)*1000)
            warmup_response.raise_for_status()
            assert warmup_response.json().get("result", {}).get("isError") is False, warmup_response.text[:250]
            samples=[]
            codes=Counter()
            async def read(i,j):
                start = time.perf_counter()
                result=await http.post(BASE+"/mcp",headers={"Mcp-Session-Id":connections[i]},
                     json={"jsonrpc":"2.0","id":j+1,"method":"tools/call","params":{
                      "name":"read","arguments":{"path":f"src/mcp/{['scheduler.py','protocol.py'][j]}"}}})
                samples.append((time.perf_counter()-start)*1000)
                payload=result.json()
                codes[str((result.status_code,payload.get("result",{}).get("isError"),"error" in payload))]+=1
                return result.status_code==200 and payload.get("result",{}).get("isError") is False
            start=time.perf_counter()
            results=await asyncio.gather(*(read(i,j) for i in range(10) for j in range(2)))
            elapsed=time.perf_counter()-start
            samples.sort()
            print(json.dumps({"agents":10,"calls":20,"real_pi":True,"cold_start_ms":cold_start_ms,"successful":sum(results),
                "total_ms":round(elapsed*1000),"p50_ms":round(samples[9]),
                "p95_ms":round(samples[int(19*.95)]),"p99_ms":round(samples[18]),
                "throughput_s":round(20/elapsed,2),"statuses":dict(codes)},ensure_ascii=False))
            assert all(results)
            for sid in connections:
                await http.delete(BASE+"/mcp",headers={"Mcp-Session-Id":sid})
    finally:
        server.terminate()
        try:server.wait(timeout=8)
        except subprocess.TimeoutExpired:server.kill()


if __name__=="__main__":
    asyncio.run(main())

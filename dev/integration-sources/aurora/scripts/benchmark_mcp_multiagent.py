"""Benchmark MCP multiagente reproducible (sin tocar servidor 7779).

Ejecuta Litestar ASGI en memoria. Simula host Pi con retrasos controlados.
No altera archivos del usuario: sesiones MCP en directorio temporal.
"""
import asyncio
import json
import logging
import statistics
import sys
import tempfile
import time
from collections import Counter, defaultdict
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from litestar import Litestar
import httpx
from mcp import router, protocol
from mcp.scheduler import scheduler


def percentile(samples, p):
    sorted_values = sorted(samples)
    return round(sorted_values[int((len(sorted_values) - 1) * p)], 1) if samples else 0


logging.getLogger('httpx').setLevel(logging.WARNING)


async def bench(n_agents=10, calls_per_agent=4, latency=0.08, kind="read", expect_overload=False):
    server = Litestar(route_handlers=[router.mcp_streamable, router.mcp_terminate])
    seen = defaultdict(list)
    running = 0
    peak = 0
    async def fake_execute(tool, args, **kwargs):
        nonlocal running, peak
        running += 1
        peak = max(peak, running)
        user = kwargs.get("owner", {}).get("instancia", "")
        seen[user].append("start")
        try:
            await asyncio.sleep(latency)
            return {"output":"ok","is_error":False}
        finally:
            running -= 1

    async def approve(*_args, **_kwargs):
        return True

    with tempfile.TemporaryDirectory() as tmp, patch.object(router, "_SESSION_FILE", Path(tmp) / "sessions.json"), patch.object(
        router, "_SESSIONS", {}), patch("pi_tools.execute", new=fake_execute), patch.object(
        protocol, "request_approval", new=approve):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server), base_url="http://mcp.test",
                                     timeout=30) as client:
            async def initialize(i):
                result = await client.post("/mcp", json={"jsonrpc":"2.0", "id": 1,"method":"initialize",
                    "params":{"protocolVersion":"2025-11-25","capabilities":{},
                              "clientInfo":{"name":f"benchmark-{i}","version":"1"}}})
                assert result.status_code == 200, result.text
                return result.headers["mcp-session-id"]
            sessions = await asyncio.gather(*(initialize(i) for i in range(n_agents)))
            times = []
            statuses = Counter()
            async def call(i, j):
                begin = time.perf_counter()
                response = await client.post("/mcp", headers={"Mcp-Session-Id": sessions[i]},
                    json={"jsonrpc":"2.0","id":j+2,"method":"tools/call",
                          "params":{"name":kind,"arguments":{
                              "path":f"benchmark-{i}-{j}.txt"} if kind=="read" else {"command":"echo test"}}})
                times.append(1000 * (time.perf_counter()-begin))
                payload = response.json()
                statuses[(response.status_code, "error" in payload or payload.get("result",{}).get("isError",False))] += 1
                return payload
            start = time.perf_counter()
            responses = await asyncio.gather(*(call(i, j) for i in range(n_agents)
                                               for j in range(calls_per_agent)))
            wall = time.perf_counter()-start
            success = sum(r.get('result',{}).get('isError') is False for r in responses)
            busy = sum(r.get('error',{}).get('code') == -32002 for r in responses)
            good = success == len(responses)
            print(json.dumps({"agents":n_agents,"calls":len(responses),"tool":kind,"simulated_tool_ms":latency*1000,
                "pass":good,"successful":success,"rejected_busy":busy,"wall_ms":round(wall*1000,1),"throughput_tools_s":round(len(responses)/wall,1),
                "p50_ms":percentile(times,.5),"p95_ms":percentile(times,.95),"p99_ms":percentile(times,.99),
                "max_simultaneous_tool_executions":peak,"status_counts":{str(k):v for k,v in statuses.items()},
                "scheduler":scheduler.stats()},ensure_ascii=False))
            assert peak <= scheduler.LANES[scheduler.classify(kind)]
            if expect_overload:
                assert busy > 0 and success + busy == len(responses), (success,busy,len(responses))
            else:
                assert good
            for sid in sessions:
                await client.delete("/mcp",headers={"Mcp-Session-Id":sid})


async def main():
    await bench(10, 5, .06, "read")
    await bench(20, 4, .06, "read")
    await bench(10, 3, .16, "bash")
    await bench(40, 6, .12, "read", expect_overload=True)


if __name__ == "__main__":
    asyncio.run(main())

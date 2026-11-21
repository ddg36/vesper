"""Bounded, destructive-action-free synthetic MCP stress over real loopback HTTP.

All inputs and outputs are fabricated in memory. No user files, browsers,
LLMs, shell commands or production MCP listeners are accessed.
Only aggregate measurements are printed; payloads are never logged.
"""
import asyncio
from collections import Counter, defaultdict
import gc
import json
import logging
from pathlib import Path
import socket
import statistics
import sys
import tempfile
import time

import httpx
import psutil
import uvicorn
from litestar import Litestar

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from mcp import protocol, router

logging.getLogger("httpx").setLevel(logging.ERROR)
logging.getLogger("uvicorn").setLevel(logging.CRITICAL)
SMALL = "x" * 8192
JUMBO = "y" * 1_048_576
INBOUND = "z" * 131072
SAMPLES = []
COUNTS = Counter()
STAGE_SAMPLES = defaultdict(lambda: {"server": [], "outside": []})
OUTPUT_BYTES = 0
PEAK_RSS = 0
MAX_ACTIVE = 0


async def fake_execute(name, arguments, owner=None):
    path = arguments["path"]
    if path.startswith("stall:"):
        await asyncio.sleep(15)
    elif path.startswith("burst:"):
        await asyncio.sleep(.15)
    else:
        await asyncio.sleep(.001)
    return {"output": path + "\n" + (JUMBO if path.startswith("jumbo:") else SMALL),
            "is_error": False}


def percentiles(values):
    s = sorted(values)
    return {f"p{p}_ms": round(s[min(len(s)-1, int((len(s)-1)*p/100))], 2)
            for p in (50, 95, 99)} if s else {}


async def main():
    global OUTPUT_BYTES, PEAK_RSS, MAX_ACTIVE
    original_execute = __import__("pi_tools").execute
    __import__("pi_tools").execute = fake_execute
    process = psutil.Process()
    handles = lambda: process.num_handles() if hasattr(process, "num_handles") else process.num_fds()
    before = {"rss_mb": round(process.memory_info().rss / 1048576, 2), "handles": handles()}
    # No persistent records from the normal Aurora MCP server are touched.
    with tempfile.TemporaryDirectory(prefix="aurora-mcp-synthetic-") as tmp:
        router._SESSION_FILE = Path(tmp) / "sessions.json"
        router._SESSIONS = {}
        app = Litestar(route_handlers=[router.mcp_streamable, router.mcp_terminate, router.mcp_status])
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.listen(512)
        sock.setblocking(False)
        config = uvicorn.Config(app, host="127.0.0.1", log_level="critical",
                                lifespan="off", access_log=False, timeout_keep_alive=3)
        server = uvicorn.Server(config)
        server_task = asyncio.create_task(server.serve(sockets=[sock]))
        monitor_stop = False

        async def monitor():
            global PEAK_RSS, MAX_ACTIVE
            while not monitor_stop:
                PEAK_RSS = max(PEAK_RSS, process.memory_info().rss)
                MAX_ACTIVE = max(MAX_ACTIVE, protocol.scheduler.total)
                await asyncio.sleep(.05)

        monitor_task = asyncio.create_task(monitor())
        try:
            for _ in range(100):
                if server.started:
                    break
                await asyncio.sleep(.02)
            assert server.started, "synthetic loopback server did not start"
            use_asgi = "--asgi" in sys.argv
            base = "http://aurora.synthetic/mcp" if use_asgi else f"http://127.0.0.1:{port}/mcp"
            transport = httpx.ASGITransport(app=app) if use_asgi else None
            async with httpx.AsyncClient(transport=transport, timeout=httpx.Timeout(20.0, connect=3.0),
                    trust_env=False, limits=httpx.Limits(max_connections=256,
                    max_keepalive_connections=64, keepalive_expiry=5)) as client:

                async def init(i):
                    response = await client.post(base, json={
                        "jsonrpc": "2.0", "id": 1, "method": "initialize",
                        "params": {"protocolVersion": "2025-11-25", "capabilities": {},
                        "clientInfo": {"name": f"synthetic-{i}", "version": "1"}}},
                        headers={"Accept": "application/json, text/event-stream"})
                    assert response.status_code == 200, ("initialize", response.status_code)
                    return response.headers["mcp-session-id"]

                sessions = await asyncio.gather(*(init(i) for i in range(32)))
                async def call(si, rid, path, *, inbound=False, ai=None):
                    global OUTPUT_BYTES
                    headers = {"Mcp-Session-Id": sessions[si],
                               "Accept": "application/json, text/event-stream"}
                    if ai is not None:
                        headers["X-Aurora-Agent-Id"] = ai
                    begin = time.perf_counter()
                    method = "ping" if path.startswith("ping:") else "tools/call"
                    request_data = {"jsonrpc": "2.0", "id": rid, "method": method}
                    if method == "tools/call":
                        request_data["params"] = {"name": "read", "arguments": {"path": path,
                            **({"synthetic_padding": INBOUND} if inbound else {})}}
                    response = await client.post(base, headers=headers, json=request_data)
                    elapsed = (time.perf_counter() - begin) * 1000
                    OUTPUT_BYTES += len(response.content)
                    payload = response.json()
                    code = payload.get("error", {}).get("code")
                    if response.status_code != 200:
                        code = f"http_{response.status_code}"
                    elif code is None and method == "ping":
                        if payload.get("result") != {}:
                            code = "unexpected_ping_result"
                    elif code is None and payload.get("result", {}).get("isError"):
                        code = "tool_error"
                    elif code is None:
                        content = payload.get("result", {}).get("content") or []
                        if not content or not content[0].get("text", "").startswith(path + "\n"):
                            code = "corrupt_first_block"
                        elif len(content) != 1:
                            code = "unexpected_extra_block"
                        elif "[Aurora | tarea activa]" in content[0].get("text", ""):
                            code = "task_banner"
                    if "--profile" in sys.argv and method == "tools/call" and code is None:
                        timing = payload["result"].get("_meta", {}).get("aurora/timing", {})
                        server_ms = timing.get("processingElapsedMs")
                        if isinstance(server_ms, (int, float)):
                            samples = STAGE_SAMPLES[path.split(":", 1)[0]]
                            samples["server"].append(server_ms)
                            samples["outside"].append(max(0, elapsed - server_ms))
                    COUNTS["success" if code is None else str(code)] += 1
                    return elapsed, code

                async def phase(label, n, workers, prefix, *, inbound=False):
                    start = time.perf_counter()
                    timings = []
                    cursor = 0
                    prior = COUNTS.copy()
                    errors = 0
                    async def worker(index):
                        nonlocal cursor, errors
                        while cursor < n:
                            j = cursor
                            cursor += 1
                            duration, error = await call(index % 32, j + 100, f"{prefix}:{j}",
                                                         inbound=inbound)
                            timings.append(duration)
                            errors += error is not None
                    await asyncio.gather(*(worker(i) for i in range(workers)))
                    wall = time.perf_counter() - start
                    result = {"phase": label, "calls": n, "workers": workers,
                              "seconds": round(wall, 2),
                              "calls_per_s": round(n / wall, 1),
                              **percentiles(timings), "errors": errors,
                              "error_kinds": dict(COUNTS - prior)}
                    if "--profile" in sys.argv:
                        result["scheduler"] = protocol.scheduler.stats()
                        stage = STAGE_SAMPLES[prefix]
                        result["server_ms"] = percentiles(stage["server"])
                        result["outside_ms"] = percentiles(stage["outside"])
                    print(json.dumps(result, separators=(",", ":")), flush=True)
                    return result

                if "--quick" in sys.argv:
                    await phase("quick_300_ping", 300, 32, "ping")
                    sustained = await phase("quick_300_8KiB", 300, 32, "small")
                elif "--remaining" in sys.argv:
                    sustained = await phase("2k_sustained_8KiB", 2000, 32, "small")
                else:
                    sustained = await phase("10k_sustained_8KiB", 10000, 32, "small")
                jumbo_n, jumbo_workers = (32, 8) if "--quick" in sys.argv else (320, 20)
                jumbo = await phase("jumbo_1MiB_out_128KiB_in", jumbo_n, jumbo_workers,
                                    "jumbo", inbound=True)

                # Deliberately create more in-flight work than the bounded scheduler
                # accepts, demonstrating graceful overload rather than a deadlock.
                start = time.perf_counter()
                burst_n = 96 if "--quick" in sys.argv else 384
                tasks = [asyncio.create_task(call(i % 32, 20000 + i,
                         f"burst:{i}")) for i in range(burst_n)]
                burst_results = await asyncio.gather(*tasks)
                burst_counts = Counter(str(e) if e is not None else "success"
                                       for _, e in burst_results)
                print(json.dumps({"phase": f"{burst_n}_simultaneous_burst",
                      "seconds": round(time.perf_counter() - start, 2),
                      "outcomes": dict(burst_counts),
                      **percentiles([x[0] for x in burst_results])},
                      separators=(",", ":")), flush=True)

                # Cancellation must release both executing and queued requests.
                # One explicit agent ID is essential to correlate cancellations.
                start = time.perf_counter()
                running = [asyncio.create_task(call(0, 30000+i, f"stall:{i}",
                           ai="synthetic-cancel")) for i in range(14)]
                # Wait for server registration, not an arbitrary startup delay.
                for _ in range(500):
                    if len(protocol._ACTIVE_REQUESTS) >= 14:
                        break
                    await asyncio.sleep(.01)
                else:
                    raise AssertionError("cancellation requests did not register")
                cancellation = await asyncio.gather(*(client.post(base,
                    headers={"Mcp-Session-Id": sessions[0],
                             "X-Aurora-Agent-Id": "synthetic-cancel"},
                    json={"jsonrpc": "2.0", "method": "notifications/cancelled",
                          "params": {"requestId": 30000+i}})
                    for i in range(14)))
                cancelled = await asyncio.wait_for(asyncio.gather(*running), timeout=5)
                canceled_codes = Counter(str(code) for _, code in cancelled)
                print(json.dumps({"phase": "14_inflight_cancellations",
                     "seconds": round(time.perf_counter() - start, 2),
                     "notification_codes": dict(Counter(r.status_code for r in cancellation)),
                     "result_codes": dict(canceled_codes)}, separators=(",", ":")), flush=True)

                # Same JSON-RPC ID, multiple client identities and payloads.
                collisions = await asyncio.gather(*(call(1, 50000, f"small:collision:{i}",
                          ai=f"synthetic-agent-{i}") for i in range(16)))
                print(json.dumps({"phase": "16_colliding_rpc_ids",
                    "successful": sum(err is None for _, err in collisions),
                    "errors": dict(Counter(str(err) for _, err in collisions if err))},
                    separators=(",", ":")), flush=True)

                for sid in sessions:
                    response = await client.delete(base, headers={"Mcp-Session-Id": sid})
                    assert response.status_code == 204, response.status_code

            await asyncio.sleep(.15)
            gc.collect()
            after = {"rss_mb": round(process.memory_info().rss / 1048576, 2),
                     "handles": handles()}
            result = {"phase": "resource_integrity",
                "before": before, "after_before_server_shutdown": after,
                "peak_rss_mb": round(PEAK_RSS / 1048576, 2),
                "peak_running_tools": MAX_ACTIVE,
                "scheduler_active": protocol.scheduler.total,
                "scheduler_waiting": protocol.scheduler.waiting,
                "scheduler_jobs": len(protocol.scheduler.jobs),
                "active_calls": len(protocol._ACTIVE_CALLS),
                "active_wire": len(protocol._ACTIVE_WIRE),
                "active_requests": len(protocol._ACTIVE_REQUESTS),
                "sessions_left": len(router._SESSIONS),
                "wire_bytes_processed_mb": round(OUTPUT_BYTES / 1048576, 1)}
            print(json.dumps(result, separators=(",", ":")), flush=True)
            assert result["scheduler_active"] == 0
            assert result["scheduler_waiting"] == 0
            assert result["scheduler_jobs"] == 0
            assert result["active_calls"] == 0
            assert result["active_wire"] == 0
            assert result["active_requests"] == 0
            assert result["sessions_left"] == 0
            assert sum(err is None for _, err in collisions) == 16
            assert sustained["errors"] == 0 and jumbo["errors"] == 0
            assert canceled_codes.get("-32800", 0) == 14
            print("SYNTHETIC_STRESS_OK", flush=True)
        finally:
            monitor_stop = True
            await monitor_task
            server.should_exit = True
            await asyncio.wait_for(server_task, timeout=10)
            sock.close()
            __import__("pi_tools").execute = original_execute


if __name__ == "__main__":
    asyncio.run(main())

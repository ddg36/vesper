"""Isolated real-loopback before/after benchmark; never uses paired user data."""
import argparse
import asyncio
import gc
import importlib.util
import json
import os
from pathlib import Path
import statistics
import sys
import time
import tracemalloc

import psutil

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))


async def run(mode, iterations):
    if mode == "baseline":
        path = ROOT / "user/backups/bridge-audit-20261105/src__tools__vesper_bridge.py"
        spec = importlib.util.spec_from_file_location("tools._vesper_baseline", path)
        bridge = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(bridge)
    else:
        from tools import vesper_bridge as bridge
    counts = {"connections": 0, "requests": 0, "catalog": 0, "active": 0}
    writers = set()

    async def serve(reader, writer):
        counts["connections"] += 1
        counts["active"] += 1
        writers.add(writer)
        try:
            while await reader.readline():
                headers = {}
                while True:
                    line = await reader.readline()
                    if line in (b"\r\n", b"\n", b""):
                        break
                    key, val = line.decode().split(":", 1)
                    headers[key.lower()] = val.strip()
                raw = await reader.readexactly(int(headers.get("content-length", 0)))
                message = json.loads(raw)
                counts["requests"] += 1
                if message["method"] == "tools/list":
                    counts["catalog"] += 1
                    value = {"tools": [{"name": "notes.list"}]}
                else:
                    value = {"content": [{"type": "text", "text": "ok"}], "isError": False}
                body = json.dumps({"jsonrpc": "2.0", "id": message["id"], "result": value}).encode()
                writer.write(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "
                             + str(len(body)).encode() + b"\r\n\r\n" + body)
                await writer.drain()
                if headers.get("connection", "").lower() == "close":
                    break
        except (ConnectionError, asyncio.IncompleteReadError):
            pass
        finally:
            writers.discard(writer)
            writer.close()
            await writer.wait_closed()
            counts["active"] -= 1

    server = await asyncio.start_server(serve, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]
    os.environ["AURORA_VESPER_MCP_URL"] = f"http://127.0.0.1:{port}/api/mcp"
    os.environ["AURORA_VESPER_MCP_TOKEN"] = "benchmark-not-a-real-token"
    process = psutil.Process()
    tracemalloc.start()
    async def invoke():
        value = await bridge.bridge_call({"tool": "notes.list"}, {})
        assert value["ok"], value
    try:
        for _ in range(100):
            await invoke()
        gc.collect()
        before = {"heap": tracemalloc.get_traced_memory()[0], "rss": process.memory_info().rss,
                  "handles": process.num_handles() if hasattr(process, "num_handles") else process.num_fds()}
        counts_before = dict(counts)
        samples = []
        for _ in range(iterations):
            started = time.perf_counter()
            await invoke()
            samples.append((time.perf_counter() - started) * 1000)
        gc.collect()
        after = {"heap": tracemalloc.get_traced_memory()[0], "rss": process.memory_info().rss,
                 "handles": process.num_handles() if hasattr(process, "num_handles") else process.num_fds()}
        samples.sort()
        result = {"mode": mode, "iterations": iterations, "median_ms": statistics.median(samples),
                  "p95_ms": samples[int(len(samples) * .95)], "p99_ms": samples[int(len(samples) * .99)],
                  "counts": counts, "counts_before": counts_before, "before": before, "after": after}
        if hasattr(bridge, "close_bridge"):
            await bridge.close_bridge()
        await asyncio.sleep(.02)
        result["active_connections_after_close"] = counts["active"]
        print(json.dumps(result, indent=2))
    finally:
        for writer in list(writers):
            writer.close()
        server.close()
        await server.wait_closed()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=("baseline", "current"), required=True)
    parser.add_argument("--iterations", type=int, default=10000)
    args = parser.parse_args()
    asyncio.run(run(args.mode, args.iterations))

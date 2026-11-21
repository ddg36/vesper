"""Synthetic jumbo request/response benchmark; no external I/O or payload logging."""
import asyncio
import gc
import json
from pathlib import Path
import statistics
import sys
import time

import psutil

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from mcp import protocol
from unittest.mock import patch


async def main():
    process = psutil.Process()
    before_rss = process.memory_info().rss
    stats = []
    large_input = "I" * (128 * 1024)
    async def fake_execute(tool, args, owner=None):
        return {"output": args["path"] + "\n" + current_output, "is_error": False}

    with patch("pi_tools.execute", new=fake_execute):
        for mb, count in ((1, 96), (8, 16), (16, 4)):
            current_output = "O" * (mb * 1024 * 1024)
            durations = []
            sizes = []
            for index in range(count):
                req = {"jsonrpc": "2.0", "id": index + 1, "method": "tools/call",
                       "params": {"name": "read",
                       "arguments": {"path": f"synthetic-jumbo-{mb}-{index}",
                                     "synthetic_padding": large_input}}}
                start = time.perf_counter()
                response = await protocol.handle_rpc(req, client_id="synthetic-jumbo",
                                                     strict=True)
                stamped = protocol.stamp_tool_reply(req, response)
                raw = json.dumps(stamped, ensure_ascii=False, separators=(",", ":")).encode()
                restored = json.loads(raw)
                actual = restored["result"]["content"]
                assert len(actual) == 1 and actual[0]["type"] == "text"
                assert actual[0]["text"].startswith(f"synthetic-jumbo-{mb}-{index}\n")
                assert len(actual[0]["text"]) >= mb * 1048576
                assert not actual[0]["text"].startswith("[Aurora |")
                assert restored["result"].get("_meta", {}).get("aurora/task")
                durations.append((time.perf_counter() - start) * 1000)
                sizes.append(len(raw))
                del raw, restored, stamped, response
            durations.sort()
            stats.append({"response_mb": mb, "requests": count,
                          "wire_mb": round(sum(sizes) / 1048576, 2),
                          "median_ms": round(statistics.median(durations), 2),
                          "p95_ms": round(durations[int((len(durations)-1)*.95)], 2),
                          "max_ms": round(max(durations), 2)})
            print(json.dumps(stats[-1], separators=(",", ":")), flush=True)
            del current_output
    gc.collect()
    after_rss = process.memory_info().rss
    print(json.dumps({"total_requests": sum(s["requests"] for s in stats),
          "total_wire_mb": round(sum(s["wire_mb"] for s in stats), 2),
          "rss_start_mb": round(before_rss / 1048576, 2),
          "rss_after_mb": round(after_rss / 1048576, 2),
          "scheduler_active": protocol.scheduler.total,
          "active_calls": len(protocol._ACTIVE_CALLS),
          "active_wire": len(protocol._ACTIVE_WIRE),
          "active_requests": len(protocol._ACTIVE_REQUESTS)},
          separators=(",", ":")), flush=True)
    assert protocol.scheduler.total == 0
    assert not protocol._ACTIVE_CALLS and not protocol._ACTIVE_WIRE
    assert not protocol._ACTIVE_REQUESTS
    print("SYNTHETIC_JUMBO_MCP_PASS")


if __name__ == "__main__":
    asyncio.run(main())

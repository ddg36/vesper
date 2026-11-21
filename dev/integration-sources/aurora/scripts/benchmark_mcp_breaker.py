"""Adversarial MCP breaker: synthetic requests only, no user-state changes.

Runs the *real* MCP router/protocol through ASGITransport, but patches the Pi
host to an in-memory fake. Sessions are redirected to a temporary directory.
Prints concise JSON metrics, never inputs or outputs.
"""
import asyncio
from collections import Counter
import gc
import json
import logging
from pathlib import Path
import psutil
import statistics
import sys
import tempfile
import time
from unittest.mock import patch

from litestar import Litestar
import httpx

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"src"))
from mcp import router,protocol

logging.getLogger("httpx").setLevel(logging.ERROR)
proc=psutil.Process()


def report(case, **kwargs):
    print(json.dumps({"case":case,**kwargs},separators=(",",":"),ensure_ascii=False),flush=True)


def percentile(values,p):
    s=sorted(values)
    return round(s[min(len(s)-1,int((len(s)-1)*p/100))],2) if s else 0


async def main():
    before=proc.memory_info().rss
    running=0
    peak=0
    calls=0

    async def fake_execute(name,args,owner=None):
        nonlocal running,peak,calls
        calls+=1
        running+=1
        peak=max(running,peak)
        try:
            path=args.get("path","")
            if path.startswith("slow-"):
                await asyncio.sleep(.16)
            elif path.startswith("fault-"):
                raise RuntimeError("synthetic crashed tool")
            elif path.startswith("giant-"):
                await asyncio.sleep(.005)
                return {"is_error":False,"output":path+"\n"+("G"*3145728)}
            else:
                await asyncio.sleep(.001)
            return {"is_error":False,"output":"SYNTHETIC-OK"}
        finally:
            running-=1

    original_sessions=router._SESSIONS
    original_file=router._SESSION_FILE
    with tempfile.TemporaryDirectory(prefix="mcp-breaker-") as root:
        router._SESSIONS={}
        router._SESSION_FILE=Path(root)/"sessions.json"
        try:
            app=Litestar(route_handlers=[router.mcp_streamable,router.mcp_terminate,router.mcp_status])
            with patch("pi_tools.execute",new=fake_execute):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                      base_url="http://synthetic.test",timeout=25) as client:
                    async def initialize(i):
                        r=await client.post("/mcp",json={"jsonrpc":"2.0","id":1,
                           "method":"initialize","params":{"protocolVersion":"2025-11-25",
                           "capabilities":{},"clientInfo":{"name":f"malicious-synthetic-{i}","version":"1"}}})
                        return r
                    start=time.perf_counter()
                    session_replies=await asyncio.gather(*(initialize(i) for i in range(384)))
                    session_ms=(time.perf_counter()-start)*1000
                    ok=[r.headers["mcp-session-id"] for r in session_replies if r.status_code==200]
                    report("session_storm_384",init_ok=len(ok),elapsed_ms=round(session_ms,1),
                           per_init_ms=round(session_ms/len(session_replies),2),
                           files_written_bytes=router._SESSION_FILE.stat().st_size)
                    assert len(ok)==384
                    sid=ok[0]

                    async def call(sid,i,path,agent=None):
                        head={"Mcp-Session-Id":sid}
                        if agent:
                            head["X-Aurora-Agent-Id"]=agent
                        r=await client.post("/mcp",headers=head,json={
                           "jsonrpc":"2.0","id":i,"method":"tools/call",
                           "params":{"name":"read","arguments":{"path":path}}})
                        v=r.json()
                        return v.get("error",{}).get("code") or (
                           "tool_error" if v.get("result",{}).get("isError") else
                           None if r.status_code==200 and "result" in v else f"http{r.status_code}")

                    # 768 in-flight tool calls through a bounded scheduler.
                    started=time.perf_counter()
                    results=await asyncio.gather(*(call(ok[i%len(ok)],10+i,
                                  "slow-"+str(i)) for i in range(768)))
                    report("768_inflight_slow",elapsed_ms=round((time.perf_counter()-started)*1000),
                           outcomes=dict(Counter(str(x) for x in results)),peak_running=peak)

                    # Simultaneous fake host exceptions must not strand jobs.
                    results=await asyncio.gather(*(call(ok[i%len(ok)],2000+i,
                                  "fault-"+str(i)) for i in range(256)))
                    report("256_crashed_tools",outcomes=dict(Counter(str(x) for x in results)))

                    # Large responses: 24 * 3 MiB, same process but no output logged.
                    durations=[]
                    errors=Counter()
                    start=time.perf_counter()
                    async def big(i):
                        begin=time.perf_counter()
                        err=await call(ok[i%len(ok)],3000+i,"giant-"+str(i))
                        durations.append((time.perf_counter()-begin)*1000)
                        errors[str(err)]+=1
                    await asyncio.gather(*(big(i) for i in range(24)))
                    report("24_large_replies_3MiB",elapsed_ms=round((time.perf_counter()-start)*1000),
                           median_ms=round(statistics.median(durations),2),
                           p95_ms=percentile(durations,95),outcomes=dict(errors))

                    # Invalid argument: hostile JSON-RPC id + oversized name,
                    # never reflect user-supplied megabytes as server errors.
                    too_long_name="n"*(1024*1024)
                    started=time.perf_counter()
                    resp=await client.post("/mcp",headers={"Mcp-Session-Id":sid},json={
                        "jsonrpc":"2.0","id":4001,"method":"tools/call",
                        "params":{"name":too_long_name,"arguments":{}}})
                    hostile=resp.json()
                    report("1MiB_unknown_tool_name",
                           error_chars=len(hostile.get("error",{}).get("message","")),
                           latency_ms=round((time.perf_counter()-started)*1000,2),
                           error_code=hostile.get("error",{}).get("code"))
                    assert len(hostile.get("error",{}).get("message",""))<4096, (
                        "UNBOUNDED_ERROR_REFLECTION")

                    malformed=await client.post("/mcp",headers={"Mcp-Session-Id":sid},
                        json={"jsonrpc":"2.0","id":4002,"method":"tools/call",
                        "params":{"name":"read","arguments":{"path":"fake"},
                        "_meta":{"aurora/taskId":["invalid","list"]}}})
                    code=malformed.json().get("error",{}).get("code")
                    report("malformed_task_id",error_code=code)
                    assert code==-32602, ("INVALID_TASK_ID_ERROR_CLASS",code)

                    for sid in ok:
                        response=await client.delete("/mcp",headers={"Mcp-Session-Id":sid})
                        assert response.status_code==204, response.status_code

            await asyncio.sleep(.03)
            gc.collect()
            report("cleanup",rss_before_mb=round(before/1048576,2),
                   rss_after_mb=round(proc.memory_info().rss/1048576,2),
                   active=protocol.scheduler.total,waiting=protocol.scheduler.waiting,
                   scheduled_jobs=len(protocol.scheduler.jobs),
                   active_calls=len(protocol._ACTIVE_CALLS),
                   active_wire=len(protocol._ACTIVE_WIRE),
                   active_requests=len(protocol._ACTIVE_REQUESTS),
                   sessions=len(router._SESSIONS),fake_calls=calls)
            assert not protocol.scheduler.total and not protocol.scheduler.waiting
            assert not protocol.scheduler.jobs and not protocol._ACTIVE_CALLS
            assert not protocol._ACTIVE_WIRE and not protocol._ACTIVE_REQUESTS
            assert not router._SESSIONS
            report("result",status="PASS")
        finally:
            router._SESSIONS=original_sessions
            router._SESSION_FILE=original_file


if __name__=="__main__":
    asyncio.run(main())

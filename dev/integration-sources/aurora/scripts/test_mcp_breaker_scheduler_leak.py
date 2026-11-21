"""Fail-first bounded scheduler state test for thousands of transient agents."""
import asyncio
import json
from pathlib import Path
import sys
import time
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"src"))
from mcp.scheduler import ToolScheduler

async def main():
    sched=ToolScheduler()
    jobs=2400
    cursor=0
    async def execute():
        await asyncio.sleep(0)
        return "ok"
    async def worker():
        nonlocal cursor
        while cursor<jobs:
            i=cursor;cursor+=1
            result=await sched.submit(f"ephemeral-client-{i}",str(i),"read",execute,
                    arguments={"path":f"synthetic-{i}.txt"})
            assert result=="ok"
    start=time.perf_counter()
    await asyncio.gather(*(worker() for _ in range(48)))
    counters={"calls":jobs,"elapsed_ms":round((time.perf_counter()-start)*1000),
        "active_jobs":sched.total,"waiting":sched.waiting,
        "retained_active_agents":len(sched.active),
        "nonzero_active_agents":sum(v!=0 for v in sched.active.values()),
        "queue_groups":len(sched.queues),"job_records":len(sched.jobs),
        "reader_locks":len(sched.readers),"resource_locks":len(sched.resources)}
    print(json.dumps(counters,separators=(",",":")),flush=True)
    assert counters["active_jobs"]==0 and counters["waiting"]==0
    assert counters["queue_groups"]==0 and counters["job_records"]==0
    assert counters["retained_active_agents"]==0,"SCHEDULER_ZERO_COUNT_AGENT_LEAK"
    print("MCP_SCHEDULER_EPHEMERAL_AGENTS_PASS",flush=True)

if __name__=="__main__":
    asyncio.run(main())

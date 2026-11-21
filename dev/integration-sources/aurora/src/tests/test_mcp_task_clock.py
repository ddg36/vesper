"""Cronómetro completo MCP: inicio explícito, tools, fin, aislamiento y stdio."""
import asyncio
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch
from datetime import datetime
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mcp import protocol, task_clock
from scripts.aurora_mcp_stdio import stamp_stdio_reply_time


def msg(id_, name, arguments=None, meta=None):
    params = {"name": name, "arguments": arguments or {}}
    if meta is not None:
        params["_meta"] = meta
    return {"jsonrpc": "2.0", "id": id_, "method": "tools/call", "params": params}


async def main():
    owner="clock-test-agent-1"
    other="clock-test-agent-2"
    with patch("pi_tools.catalog", new=AsyncMock(return_value={"tools":[]})):
        listed=await protocol.handle_rpc({"jsonrpc":"2.0", "id":1, "method":"tools/list"})
    names={t["name"] for t in listed["result"]["tools"]}
    assert {"aurora.task.start", "aurora.task.status", "aurora.task.finish"}.issubset(names)

    before=datetime.now().astimezone()
    start=await protocol.handle_rpc(msg(2, "aurora.task.start", {"title":"Reparar MCP"}), client_id=owner)
    clock=start["result"]["_meta"]["aurora/task"]
    assert clock["status"]=="running" and clock["mode"]=="explicit" and clock["toolCalls"]==0, clock
    assert (datetime.fromisoformat(clock["startedAt"])-before).total_seconds()>-0.01
    ident=clock["taskId"]
    await asyncio.sleep(.065)
    with patch("pi_tools.execute", new=AsyncMock(return_value={"output":"archivo", "is_error": False})):
        read=await protocol.handle_rpc(msg(3,"read",{"path":"file.txt"},
            {"aurora/taskId":ident}),client_id=owner)
    progress=read["result"]["_meta"]["aurora/toolProgress"]
    assert progress["name"] == "read" and progress["status"] == "ok"
    assert progress["durationMs"] >= 0 and progress["taskElapsedMs"] >= 50
    task=read["result"]["_meta"]["aurora/task"]
    assert task["completedCalls"] == 1 and task["failedCalls"] == 0
    assert task["lastCall"] == progress
    assert task["taskId"]==ident and task["toolCalls"]==1 and task["elapsedMs"]>=50,task
    # La salida posterior debe reflejar el tiempo adicional desde el inicio.
    await asyncio.sleep(.055)
    sent=protocol.stamp_tool_reply(msg(3,"read"),read)
    sent_clock=sent["result"]["_meta"]["aurora/task"]
    assert sent_clock["elapsedMs"]>task["elapsedMs"],(task,sent_clock)
    await asyncio.sleep(.040)
    stdio=stamp_stdio_reply_time(sent)
    assert stdio["result"]["_meta"]["aurora/task"]["elapsedMs"]>sent_clock["elapsedMs"]
    assert stdio["result"]["content"] == [{"type":"text", "text":"archivo"}]

    no_cross=await protocol.handle_rpc(msg(4,"aurora.task.status",{"taskId":ident}),client_id=other)
    assert no_cross["result"]["content"][0]["text"]=='{"status": "no_task"}',no_cross

    status=await protocol.handle_rpc(msg(5,"aurora.task.status"),client_id=owner)
    assert status["result"]["_meta"]["aurora/task"]["taskId"]==ident

    end=await protocol.handle_rpc(msg(6,"aurora.task.finish"),client_id=owner)
    report=end["result"]["content"][0]["text"]
    import json
    report=json.loads(report)
    assert report["completedCalls"] == 1 and report["failedCalls"] == 0, report
    assert len(report["tools"]) == 1 and report["tools"][0]["name"] == "read", report
    assert report["elapsedMs"] >= report["tools"][0]["taskElapsedMs"]
    ended=end["result"]["_meta"]["aurora/task"]
    assert ended["status"]=="finished" and ended["finishedAt"] and ended["elapsedMs"]>=150,ended
    await asyncio.sleep(.025)
    assert task_clock.summary(task_clock.get(owner,ident))["elapsedMs"]==ended["elapsedMs"]

    # Sin start explícito, la primera tool inicia tarea implícita.
    with patch("pi_tools.execute", new=AsyncMock(return_value={"output":"ok","is_error":False})):
        auto=await protocol.handle_rpc(msg(7,"read",{"path":"a"}),client_id=other)
    implicit=auto["result"]["_meta"]["aurora/task"]
    assert implicit["mode"]=="implicit" and implicit["toolCalls"]==1,implicit
    assert implicit["taskId"]!=ident
    # Nuevo start en el mismo agente cambia la tarea por defecto.
    new=await protocol.handle_rpc(msg(8,"aurora.task.start",{"title":"Siguiente tarea"}),client_id=owner)
    assert new["result"]["_meta"]["aurora/task"]["taskId"]!=ident
    # Auto-start real: no se invoca task.start; Aurora devuelve ID y recordatorio.
    auto_owner = "auto-task-agent-without-start"
    with patch("pi_tools.execute", new=AsyncMock(return_value={"output":"ok","is_error":False})), patch.object(protocol, "request_approval", new=AsyncMock(return_value=True)):
        first = await protocol.handle_rpc(msg(20, "bash", {"command":"echo test"}), client_id=auto_owner)
    assert first["result"]["_meta"]["aurora/task"]["mode"] == "implicit"
    first_note = protocol.stamp_tool_reply(msg(20,"bash"), first)
    auto_info = first_note["result"]["_meta"]["aurora/task"]
    assert auto_info["taskType"] == "process", auto_info
    assert auto_info["initialTool"] == "bash"
    assert auto_info["title"].startswith("bash: echo test")
    first_texts = [item["text"] for item in first_note["result"]["content"] if item["type"] == "text"]
    assert first_texts == ["ok"], first_texts
    with patch("pi_tools.execute", new=AsyncMock(return_value={"output":"ok","is_error":False})):
        second = await protocol.handle_rpc(msg(21,"read",{"path":"a"}),client_id=auto_owner)
    second_info = protocol.stamp_tool_reply(msg(21,"read"), second)["result"]["_meta"]["aurora/task"]
    assert second_info["taskId"] == auto_info["taskId"] and second_info["toolCalls"] == 2
    done = await protocol.handle_rpc(msg(22,"aurora.task.finish",{"taskId":auto_info["taskId"]}), client_id=auto_owner)
    assert done["result"]["_meta"]["aurora/task"]["status"] == "finished"
    finished_note = protocol.stamp_tool_reply(msg(22,"aurora.task.finish"),done)
    assert not any("tarea activa" in x.get("text","") for x in finished_note["result"]["content"])
    with patch("pi_tools.execute", new=AsyncMock(return_value={"output":"ok","is_error":False})):
        next_task = await protocol.handle_rpc(msg(23,"read",{"path":"new.txt"},
            {"aurora/taskObjective":"Inspeccionar archivos", "aurora/taskType":"audit"}),client_id=auto_owner)
    fresh = next_task["result"]["_meta"]["aurora/task"]
    assert fresh["taskId"] != auto_info["taskId"]
    assert fresh["title"] == "Inspeccionar archivos" and fresh["taskType"] == "audit"
    assert fresh["objectiveSource"] == "provided"
    print("MCP_AUTOSTART_CONTEXT_REMINDER_FINISH_AND_NEW_TASK_OK")
    print("MCP_TASK_LIFECYCLE_STAMP_ISOLATION_AND_IMPLICIT_PASS")


if __name__=="__main__":
    asyncio.run(main())

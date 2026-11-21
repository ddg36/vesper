"""Regression probes for Aurora's durable background jobs. No production processes are killed."""
import asyncio
import json
import os
import queue
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from pi_tools import bg_jobs, bg_notifications, bg_delivery


def wait(job, owner, timeout=25):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = bg_jobs.status(job, owner)
        if result["status"] not in ("starting", "running"):
            return result
        time.sleep(.2)
    raise AssertionError(f"task never finished: {job}")


def cpu(seconds):
    # Deliberately compute, rather than sleeping, with bounded duration.
    return ("python -c 'import hashlib,time; t=time.monotonic(); n=0; "
            "exec(\"while time.monotonic()-t<" + str(seconds) +
            ": hashlib.sha256(str(n).encode()).digest(); n+=1\"); print(n)'")


def check(cond, message):
    if not cond:
        raise AssertionError(message)
    print("PASS", message, flush=True)


def test_cpu_owner_and_ack():
    owner_a, owner_b = "reg-a-" + uuid.uuid4().hex, "reg-b-" + uuid.uuid4().hex
    task_a = bg_jobs.start(cpu(2), owner_a)
    task_b = bg_jobs.start(cpu(2), owner_b)
    check(task_a["runnerPid"] and task_b["runnerPid"], "2 detached supervisors launched")
    for fn in (
        lambda: bg_jobs.status(task_a["taskId"], owner_b),
        lambda: bg_jobs.output(task_a["taskId"], owner_b),
        lambda: bg_jobs.kill(task_a["taskId"], owner_b),
    ):
        try:
            fn()
        except PermissionError:
            continue
        raise AssertionError("cross-owner access unexpectedly succeeded")
    check(True, "cross-owner status/output/kill denied")
    public = bg_jobs.listing()["tasks"]
    check(not any("command" in x or "logPath" in x for x in public), "global listing hides command and log")
    for task, owner in ((task_a, owner_a), (task_b, owner_b)):
        state = wait(task["taskId"], owner)
        check(state["status"] == "finished" and state["exitCode"] == 0,
              f"CPU job completed with exit=0: {task['taskId']}")
        data = bg_jobs.output(task["taskId"], owner)
        check(data["output"].strip().isdigit(), "CPU output persisted")
        events = bg_notifications.pending(owner)
        check(sum(e["taskId"] == task["taskId"] for e in events) == 1,
              "one completion event persisted")
        check(bg_notifications.acknowledge(task["taskId"], owner), "first ACK accepted")
        check(not bg_notifications.acknowledge(task["taskId"], owner), "duplicate ACK rejected")


def test_host_restart():
    owner = "reg-host-" + uuid.uuid4().hex
    env = {**os.environ, "AURORA_BG_PYTHON": sys.executable,
           "AURORA_PI_TOOL_CWD": str(ROOT), "PYTHONPATH": str(ROOT / "src")}
    host = subprocess.Popen(["node", str(ROOT / "src/pi_tools/pi-tool-host.mjs")],
        cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, env=env, bufsize=0)
    messages = queue.Queue()
    def reader():
        for line in host.stdout:
            try:
                messages.put(json.loads(line))
            except ValueError:
                pass
    threading.Thread(target=reader, daemon=True).start()
    try:
        ready = messages.get(timeout=12)
        check(ready.get("event") == "ready", "isolated Pi/Node host initialized")
        request = {"id": "regression-start", "method": "bg_start",
                   "sessionKey": owner, "command": cpu(7)}
        host.stdin.write((json.dumps(request) + "\n").encode())
        host.stdin.flush()
        answer = messages.get(timeout=10)
        check(answer.get("ok") is True, "Node host returned bg_start immediately")
        task = answer["result"]["taskId"]
        check(bg_jobs.status(task, owner)["status"] in ("starting","running"), "job live before host loss")
        host.kill()
        host.wait(timeout=5)
        check(bg_jobs.status(task, owner)["status"] in ("starting", "running"),
              "task alive after Node host killed")
        end = wait(task, owner, timeout=25)
        check(end["status"] == "finished" and end["exitCode"] == 0,
              "detached job outlived Node and preserved exit code")
    finally:
        if host.poll() is None:
            host.kill()
            host.wait(timeout=5)


def test_kill():
    owner = "reg-kill-" + uuid.uuid4().hex
    task = bg_jobs.start(cpu(12), owner)
    deadline = time.monotonic() + 6
    while bg_jobs.status(task["taskId"], owner)["pid"] is None:
        if time.monotonic() > deadline:
            raise AssertionError("worker never launched child")
        time.sleep(.15)
    bg_jobs.kill(task["taskId"], owner)
    final = wait(task["taskId"], owner)
    check(final["status"] == "killed", "owner cancellation terminates process")


async def test_delivery_mock():
    owner = "reg-notify-" + uuid.uuid4().hex
    url = "https://chatgpt.com/c/00000000-0000-4000-8000-000000000001"
    task = bg_jobs.start(cpu(1), owner, url)
    wait(task["taskId"], owner)
    # A disconnected browser must leave the event pending, without attempting
    # to type or submit. Retry only when the exact origin tab is available.
    async def disconnected(_candidate):
        return None
    with patch("tools.agent_manager._resolve_tab_for_url", new=disconnected):
        deferred = await bg_delivery.deliver_pending_once()
    check(any(x["taskId"] == task["taskId"] for x in deferred["deferred"]),
          "disconnected browser leaves completion pending")
    check(not bg_notifications.delivery_diagnostics(task["taskId"], owner)["submissionAttempted"],
          "disconnection never marks submit attempted")
    with bg_notifications._db() as db:
        db.execute("UPDATE completions SET next_attempt=0 WHERE task_id=?", (task["taskId"],))
    actions = []
    history = []
    typed = ""
    async def resolve(candidate):
        check(candidate == url, "delivery targets exact conversation URL")
        return {"id": 1234, "url": url}
    async def ext(cmd, opts, timeout=12):
        nonlocal typed
        op = opts["op"]
        actions.append(op)
        if op == "conversation":
            return {"ok": True, "url": url, "provider": "chatgpt",
                    "messages": history}
        if op == "generation_state":
            return {"ok": True, "href": url, "provider": "chatgpt", "generating": False}
        if op == "composer":
            return {"ok": True, "texto": ""}
        if op == "read_raw":
            return {"ok": True, "texto": "\\n".join(x["content"] for x in history)}
        if op == "text":
            typed = opts["payload"]
            return {"ok": True}
        if op == "submit":
            history.append({"role": "user", "content": typed})
            return {"ok": True, "via": "provider_click"}
        raise AssertionError(op)
    async def busy(cmd, opts, timeout=12):
        op = opts["op"]
        if op == "generation_state":
            return {"href": url, "provider": "chatgpt", "generating": True}
        if op == "conversation":
            return {"url": url, "provider": "chatgpt", "messages": []}
        if op == "composer":
            return {"texto": ""}
        if op == "read_raw":
            return {"texto": ""}
        raise AssertionError(f"must never write during generation: {op}")
    with patch("tools.agent_manager._resolve_tab_for_url", new=resolve), \
         patch("tools.agent_manager._call_ext_cmd", new=busy):
        deferred = await bg_delivery.deliver_pending_once()
    check(any(x["taskId"] == task["taskId"] for x in deferred["deferred"]),
          "generation busy defers without composing/submitting")
    with bg_notifications._db() as db:
        db.execute("UPDATE completions SET next_attempt=0 WHERE task_id=?", (task["taskId"],))
    with patch("tools.agent_manager._resolve_tab_for_url", new=resolve), \
         patch("tools.agent_manager._call_ext_cmd", new=ext):
        result = await bg_delivery.deliver_pending_once()
        check(task["taskId"] in result["delivered"], "verified mock CDP delivery acknowledged")
        check(actions.count("submit") == 1, "submit fired exactly once")
        check(not any(e["taskId"] == task["taskId"] for e in bg_notifications.pending(owner)),
              "confirmed delivery removed from pending")
        other = await bg_delivery.deliver_pending_once()
        check(other["claimed"] == 0 or task["taskId"] not in other["delivered"],
              "no duplicate delivery after ACK")


if __name__ == "__main__":
    test_cpu_owner_and_ack()
    test_host_restart()
    test_kill()
    asyncio.run(test_delivery_mock())
    print("ALL BG REGRESSIONS PASSED", flush=True)

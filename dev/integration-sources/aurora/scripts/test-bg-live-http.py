"""Real Aurora HTTP MCP check, using existing local service auth.
Creates only two temporary test MCP sessions and their short CPU job.
"""
import json
import re
import sys
import time
import urllib.request
import urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from tools.agent_manager import _get_auth_token

URL = "http://127.0.0.1:7779/mcp"
token = _get_auth_token()
if not token:
    raise RuntimeError("No existing Aurora local token available")

BASE = {"Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "Authorization": "Bearer " + token}
SESSIONS = []


def call(method, params=None, session=None):
    headers = dict(BASE)
    if session:
        headers["Mcp-Session-Id"] = session
    data = {"jsonrpc": "2.0", "id": str(time.time_ns()),
            "method": method, "params": params or {}}
    request = urllib.request.Request(URL, json.dumps(data).encode(),
                                     headers=headers, method="POST")
    with urllib.request.urlopen(request, timeout=12) as response:
        result = json.loads(response.read())
        if "error" in result:
            raise AssertionError(result["error"])
        if method == "initialize":
            sid = response.headers["Mcp-Session-Id"]
            assert sid
            SESSIONS.append(sid)
            return sid
        return result.get("result", {})


def tool(session, name, args=None):
    return call("tools/call", {"name": name, "arguments": args or {}}, session)


def text(response):
    return "\n".join(c.get("text", "") for c in response.get("content", []))


def check(condition, description):
    assert condition, description
    print("PASS", description, flush=True)


try:
    params = {"protocolVersion": "2025-11-25",
              "clientInfo": {"name": "aurora-bg-regression", "version": "1"},
              "capabilities": {}}
    a = call("initialize", params)
    b = call("initialize", params)
    check(a != b, "two live authenticated MCP sessions isolated")

    tools = call("tools/list", session=a)["tools"]
    names = {x["name"] for x in tools}
    expected = {"aurora.bg_bash", "aurora.bg_list",
                "aurora.bg_notifications", "aurora.bg_ack",
                "aurora.process.status", "aurora.process.output",
                "aurora.process.kill"}
    check(expected <= names, "all seven background tools advertised on live Aurora")

    started = tool(a, "aurora.bg_bash", {
        "command": "python -c 'print(sum(i*i for i in range(5500000)))'"
    })
    check(not started.get("isError"), "live MCP accepts background CPU task")
    match = re.search(r"bg_[0-9a-f-]{36}", text(started))
    check(match is not None, "live MCP returns task UUID immediately")
    task = match.group(0)
    result_b = tool(b, "aurora.process.output", {"task_id": task})
    check(result_b.get("isError") or "mismatch" in text(result_b),
          "other live MCP owner cannot read output")
    result_b = tool(b, "aurora.process.kill", {"task_id": task})
    check(result_b.get("isError") or "mismatch" in text(result_b),
          "other live MCP owner cannot cancel task")
    deadline = time.monotonic() + 20
    while True:
        state = tool(a, "aurora.process.status", {"task_id": task})
        if " · finished · exit=" in text(state):
            break
        assert time.monotonic() < deadline, "live MCP job timed out"
        time.sleep(.25)
    check(" · finished · exit=0 ·" in text(state), "live MCP job finished exit=0")
    actual = tool(a, "aurora.process.output", {"task_id": task})
    check(not actual.get("isError") and "output" in str(actual).lower(),
          "live MCP owner retrieved log")
    inventory = tool(b, "aurora.bg_list")
    check("5500000" not in str(inventory), "global MCP inventory hides other-owner command")
    events = tool(a, "aurora.bg_notifications")
    check(task in text(events), "live MCP receives durable completion")
    ack = tool(a, "aurora.bg_ack", {"task_id": task})
    check(not ack.get("isError"), "live MCP ACK accepted")
    print("LIVE_HTTP_MCP_ALL_PASS",flush=True)
finally:
    for sid in SESSIONS:
        try:
            h = dict(BASE, **{"Mcp-Session-Id": sid})
            with urllib.request.urlopen(
                urllib.request.Request(URL, method="DELETE", headers=h),
                timeout=3
            ) as response:
                pass
        except Exception:
            pass

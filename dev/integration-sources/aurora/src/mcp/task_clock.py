"""Reloj de tareas MCP por agente. No reemplaza las métricas por herramienta.

La primera llamada real a una herramienta inicia la tarea automáticamente.
El objetivo/tipo se infieren de esa llamada o de metadatos opcionales.
Solo una identidad MCP estable permite conservar el reloj entre solicitudes.
"""
from datetime import datetime
import secrets
import time

_TASKS = {}
_CURRENT = {}
_MAX_TASKS = 2048
_MAX_IDLE_SECONDS = 24 * 60 * 60
_PRUNE_INTERVAL_SECONDS = 20
_NEXT_PRUNE_AT = 0.0


class TaskCapacityExceeded(ValueError):
    """The task clock is full of still-running tasks; never silently evict one."""


def _now():
    return datetime.now().astimezone().isoformat(timespec="milliseconds")


def _prune():
    global _NEXT_PRUNE_AT
    now = time.monotonic()
    # A normal tool call reads/updates this clock several times. Full-table
    # scans on every get() made latency grow linearly with agent count.
    if now < _NEXT_PRUNE_AT and len(_TASKS) < _MAX_TASKS:
        return
    _NEXT_PRUNE_AT = now + _PRUNE_INTERVAL_SECONDS
    old = now - _MAX_IDLE_SECONDS
    for key, value in list(_TASKS.items()):
        if value["lastSeen"] < old:
            _TASKS.pop(key, None)
    for owner, task_id in list(_CURRENT.items()):
        if (owner, task_id) not in _TASKS:
            _CURRENT.pop(owner, None)
    if len(_TASKS) >= _MAX_TASKS:
        # Historical completed tasks are disposable; live tasks are not.
        finished = sorted(
            ((key, value) for key, value in _TASKS.items() if value["status"] == "finished"),
            key=lambda entry: entry[1]["lastSeen"],
        )
        for key, _ in finished[:len(_TASKS) - _MAX_TASKS + 1]:
            _TASKS.pop(key, None)
            if _CURRENT.get(key[0]) == key[1]:
                _CURRENT.pop(key[0], None)


def start(owner, title="", *, mode="explicit", task_type=None, initial_tool=None, objective_source=None):
    if not isinstance(title, str) or len(title) > 160:
        raise ValueError("task title must be a string of up to 160 chars")
    _prune()
    if len(_TASKS) >= _MAX_TASKS:
        raise TaskCapacityExceeded("MCP task capacity reached; retry after tasks finish")
    task_id = secrets.token_hex(8)
    state = {
        "taskId": task_id,
        "title": title.strip(),
        "mode": mode,
        "taskType": task_type or "other",
        "objectiveSource": objective_source or ("explicit" if mode == "explicit" else "inferred"),
        "initialTool": initial_tool,
        "status": "running",
        "startedAt": _now(),
        "startMono": time.monotonic(),
        "lastSeen": time.monotonic(),
        "toolCalls": 0,
        "completedCalls": 0,
        "failedCalls": 0,
        "calls": [],
        "lastCall": None,
        "finishedAt": None,
        "elapsedAtFinishMs": None,
    }
    _TASKS[(owner, task_id)] = state
    _CURRENT[owner] = task_id
    return state


def get(owner, task_id=None):
    _prune()
    if task_id is not None and (not isinstance(task_id, str) or not task_id):
        raise ValueError("taskId must be a nonempty string")
    key = (owner, task_id or _CURRENT.get(owner))
    state = _TASKS.get(key)
    if state is not None:
        state["lastSeen"] = time.monotonic()
    return state


def discard_session(session_id):
    """Release clock state belonging to a closed MCP session and its agents."""
    prefix = session_id + ":ai:"
    for owner in list(_CURRENT):
        if owner == session_id or owner.startswith(prefix):
            _CURRENT.pop(owner, None)
    for key in list(_TASKS):
        if key[0] == session_id or key[0].startswith(prefix):
            _TASKS.pop(key, None)


def _inferred_objective(tool_name, arguments):
    """Descripción de la primera operación, no adivinar el encargo completo."""
    arguments = arguments if isinstance(arguments, dict) else {}
    for field in ("path", "url", "query", "command"):
        value = arguments.get(field)
        if isinstance(value, str) and value.strip():
            return f"{tool_name}: {value.strip().replace(chr(10), ' ')[:100]}"
    return f"Trabajo iniciado con {tool_name}"


def observe(owner, task_id=None, *, tool_name="", arguments=None,
            task_type=None, objective=None):
    state = get(owner, task_id)
    if state is None and task_id is not None:
        raise ValueError("unknown taskId for this MCP agent")
    if state is None or state["status"] == "finished":
        if task_id is not None:
            raise ValueError("task already finished")
        provided = isinstance(objective, str) and bool(objective.strip())
        inferred = _inferred_objective(tool_name, arguments)
        state = start(owner, objective.strip()[:160] if provided else inferred,
                      mode="implicit", task_type=task_type or "other",
                      initial_tool=tool_name,
                      objective_source="provided" if provided else "inferred")
    elif objective and isinstance(objective, str) and state["objectiveSource"] == "inferred":
        state["title"] = objective.strip()[:160]
        state["objectiveSource"] = "provided"
    state["toolCalls"] += 1
    return state



def record(owner, task_id, tool_name, duration_ms, is_error=False, status=None):
    """Store one completed tool call without adding anything to MCP content."""
    state = get(owner, task_id)
    if state is None or state["status"] != "running":
        return None
    status = status or ("error" if is_error else "ok")
    entry = {"name": tool_name, "durationMs": max(0, int(duration_ms)),
             "taskElapsedMs": max(0, round((time.monotonic() - state["startMono"]) * 1000)),
             "status": status}
    state["completedCalls"] += 1
    state["failedCalls"] += status != "ok"
    state["lastCall"] = entry
    if len(state["calls"]) < 256:
        state["calls"].append(entry)
    return entry


def report(state):
    """A compact final accounting; separate from every tool's actual output."""
    info = summary(state)
    if info is None:
        return {"status": "no_task"}
    return {"taskId": info["taskId"], "status": info["status"],
            "elapsedMs": info["elapsedMs"], "toolCalls": info["toolCalls"],
            "completedCalls": info["completedCalls"],
            "failedCalls": info["failedCalls"],
            "tools": list(state["calls"]),
            "truncated": state["completedCalls"] > len(state["calls"])}


def finish(owner, task_id=None):
    state = get(owner, task_id)
    if state is None:
        raise ValueError("no active task to finish")
    if state["status"] == "running":
        pending = state["toolCalls"] - state["completedCalls"]
        if pending:
            raise ValueError(f"task still has {pending} pending tool call(s)")
        state["elapsedAtFinishMs"] = max(0, round((time.monotonic() - state["startMono"]) * 1000))
        state["finishedAt"] = _now()
        state["status"] = "finished"
    return state


def summary(state):
    if state is None:
        return None
    duration = (state["elapsedAtFinishMs"] if state["status"] == "finished"
                else max(0, round((time.monotonic() - state["startMono"]) * 1000)))
    return {
        "taskId": state["taskId"],
        "title": state["title"],
        "mode": state["mode"],
        "taskType": state["taskType"],
        "objectiveSource": state["objectiveSource"],
        "initialTool": state["initialTool"],
        "status": state["status"],
        "startedAt": state["startedAt"],
        "finishedAt": state["finishedAt"],
        "elapsedMs": duration,
        "toolCalls": state["toolCalls"],
        "completedCalls": state["completedCalls"],
        "failedCalls": state["failedCalls"],
        "lastCall": state["lastCall"],
    }


def attach(result, state):
    meta = dict(result.get("_meta") or {})
    meta["aurora/task"] = summary(state)
    return {**result, "_meta": meta}

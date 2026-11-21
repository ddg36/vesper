import asyncio
import json
import logging
import os
import pathlib
import re
import sys
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from litestar import websocket
from litestar.connection import WebSocket

from runtime_discovery import find_node
from user_paths import USER_TERMINAL_DIR

log = logging.getLogger("aurora.terminal")

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
WORKER_DIR = ROOT_DIR / "extensions" / "aihub" / "terminal-server"
PY_WORKER = WORKER_DIR / "pty-worker.py"
JS_WORKER = WORKER_DIR / "pty-worker.js"
RUNTIME_VERSION = "3.0.0"
STARTED_AT = time.monotonic()
STATE_FILE = pathlib.Path(os.environ.get("AURORA_TERMINAL_STATE_FILE") or pathlib.Path.home() / ".aurora" / "terminal" / "session-fabric.json")
IDLE_AFTER_MS = 60_000
MAX_HISTORY = 200
MAX_AUDIT = 500
MAX_CONTEXT_PACKETS = 240

ANSI_RE = re.compile(r"\x1B(?:[@-_][0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\))")
NEEDS_INPUT_RE = re.compile(r"(?:\b(?:continue|proceed|confirm|approve|permission|select|choose|enter|input|password|passphrase)\b[^\n]{0,80}[?:]\s*$|\[[yYnN]\]\s*$|\(y/n\)\s*$|press\s+(?:enter|return|any key)|waiting\s+for\s+(?:input|approval|confirmation)|needs?\s+(?:input|approval|confirmation))", re.I)
ERROR_RE = re.compile(r"(?:^|\b)(?:error|failed|failure|fatal|exception|traceback|panic|segmentation fault|permission denied|command not found|npm ERR!|ELIFECYCLE)(?:\b|:)", re.I)
BLOCKED_RE = re.compile(r"(?:\bblocked\b|waiting\s+(?:on|for)\s+(?:another|dependency|job|task|process|agent)|cannot\s+continue|unable\s+to\s+proceed|dependency\s+(?:missing|failed|blocked))", re.I)


def now_ms() -> int:
    return int(time.time() * 1000)


def normalize_text(value: Any, maximum: int = 4000) -> str:
    return str(value or "").strip()[:maximum]


def normalize_array(value: Any, maximum: int = 24) -> list[str]:
    if not isinstance(value, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in value:
        text = str(item or "").strip()
        if text and text not in seen:
            out.append(text)
            seen.add(text)
        if len(out) >= maximum:
            break
    return out


def detect_pulse(value: str) -> dict[str, str]:
    clean = ANSI_RE.sub("", str(value or "")).replace("\r", "")[-6000:]
    tail = "\n".join(line.rstrip() for line in clean.split("\n") if line.rstrip())[-6000:]
    if NEEDS_INPUT_RE.search(tail):
        return {"status": "waiting_input", "attention": "high", "attentionReason": "needs_input"}
    if ERROR_RE.search(tail):
        return {"status": "error", "attention": "high", "attentionReason": "error_detected"}
    if BLOCKED_RE.search(tail):
        return {"status": "blocked", "attention": "medium", "attentionReason": "blocked_detected"}
    return {"status": "working", "attention": "none", "attentionReason": ""}


class SessionFabric:
    def __init__(self, state_file: pathlib.Path = STATE_FILE):
        self.state_file = state_file
        self.records: dict[str, dict] = {}
        self.history: list[dict] = []
        self.audit: list[dict] = []
        self.context_packets: list[dict] = []
        self.saved_active: list[dict] = []
        self._load()

    def _load(self) -> None:
        try:
            parsed = json.loads(self.state_file.read_text(encoding="utf-8"))
        except Exception:
            parsed = {}
        self.history = list(parsed.get("history") or [])[-MAX_HISTORY:]
        self.audit = list(parsed.get("audit") or [])[-MAX_AUDIT:]
        self.context_packets = list(parsed.get("contextPackets") or [])[-MAX_CONTEXT_PACKETS:]
        self.saved_active = list(parsed.get("active") or [])

    def persist(self) -> None:
        try:
            self.state_file.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "version": 3,
                "updatedAt": now_ms(),
                "active": [self.public_record(record) for record in self.records.values()],
                "history": self.history[-MAX_HISTORY:],
                "audit": self.audit[-MAX_AUDIT:],
                "contextPackets": self.context_packets[-MAX_CONTEXT_PACKETS:],
            }
            self.state_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as exc:
            log.debug("terminal fabric persist: %s", exc)

    def create(self, session: "TerminalSession", data: dict | None = None) -> dict:
        data = data or {}
        ts = now_ms()
        record = {
            "fabricId": str(uuid.uuid4()), "sessionId": session.id,
            "name": normalize_text(data.get("name") or session.name or f"terminal-{session.id[:6]}", 120),
            "mission": normalize_text(data.get("mission"), 1000),
            "project": normalize_text(data.get("project") or pathlib.Path(session.cwd).name, 240),
            "cwd": session.cwd, "agentType": normalize_text(data.get("agentType") or "shell", 80),
            "tags": normalize_array(data.get("tags")), "notes": normalize_text(data.get("notes"), 4000),
            "nextAction": normalize_text(data.get("nextAction"), 1000), "parentId": normalize_text(data.get("parentId"), 120),
            "fleetId": normalize_text(data.get("fleetId"), 120), "role": normalize_text(data.get("role"), 120),
            "dependencies": normalize_array(data.get("dependencies"), 32), "status": "working", "attention": "none",
            "attentionReason": "", "createdAt": session.created_at, "updatedAt": ts, "lastActivityAt": ts,
            "lastOutputAt": 0, "lastHumanInputAt": 0, "statusSince": ts, "closedAt": 0, "exitCode": None,
        }
        self.records[session.id] = record
        self.persist()
        return record

    def finalize_recovery(self) -> None:
        if not self.saved_active:
            return
        ts = now_ms()
        for item in self.saved_active:
            snap = {**item, "status": "idle", "attention": "medium", "attentionReason": "interrupted_restart", "updatedAt": ts, "statusSince": ts, "closedAt": item.get("closedAt") or ts}
            self._archive_snapshot(snap, persist=False)
        self.saved_active = []
        self.persist()

    def public_record(self, record: dict) -> dict:
        keys = ("sessionId", "fabricId", "name", "mission", "project", "cwd", "agentType", "tags", "notes", "nextAction", "parentId", "fleetId", "role", "dependencies", "status", "attention", "attentionReason", "createdAt", "updatedAt", "lastActivityAt", "lastOutputAt", "lastHumanInputAt", "statusSince", "closedAt", "exitCode")
        return {key: record.get(key, "" if key in {"cwd", "fleetId", "role"} else None) for key in keys}

    def public_session(self, session: "TerminalSession") -> dict:
        record = self.records.get(session.id) or self.create(session, {})
        return {"id": session.id, "cwd": session.cwd, "cols": session.cols, "rows": session.rows, "closed": session.closed, **self.public_record(record), "transport": "stdio-worker"}

    def set_status(self, record: dict, status: str, attention: str = "none", reason: str = "") -> bool:
        attention = attention if attention in {"none", "low", "medium", "high"} else "none"
        reason = normalize_text(reason, 160)
        changed = record.get("status") != status or record.get("attention") != attention or record.get("attentionReason") != reason
        if changed:
            ts = now_ms(); record.update(status=status, attention=attention, attentionReason=reason, statusSince=ts, updatedAt=ts)
        return changed

    def update(self, session: "TerminalSession", patch: dict) -> bool:
        record = self.records.get(session.id) or self.create(session, {})
        before = json.dumps(self.public_record(record), sort_keys=True)
        limits = {"name": 120, "mission": 1000, "project": 240, "agentType": 80, "notes": 4000, "nextAction": 1000, "parentId": 120, "fleetId": 120, "role": 120}
        for key, limit in limits.items():
            if key in patch:
                value = normalize_text(patch.get(key), limit)
                record[key] = value or (record.get(key) if key == "name" else ("shell" if key == "agentType" else ""))
        if "tags" in patch: record["tags"] = normalize_array(patch.get("tags"))
        if "dependencies" in patch: record["dependencies"] = normalize_array(patch.get("dependencies"), 32)
        if patch.get("status") in {"working", "waiting_input", "blocked", "error", "done", "idle"}:
            self.set_status(record, patch["status"], patch.get("attention") or record.get("attention", "none"), patch.get("attentionReason") or record.get("attentionReason", ""))
        record["updatedAt"] = now_ms(); self.persist()
        return before != json.dumps(self.public_record(record), sort_keys=True)

    def note_input(self, session: "TerminalSession") -> bool:
        record = self.records.get(session.id) or self.create(session, {})
        ts = now_ms(); record["lastHumanInputAt"] = ts; record["lastActivityAt"] = ts
        changed = self.set_status(record, "working", "none", ""); self.persist(); return changed

    def note_output(self, session: "TerminalSession", data: str) -> bool:
        record = self.records.get(session.id) or self.create(session, {})
        ts = now_ms(); record["lastOutputAt"] = ts; record["lastActivityAt"] = ts
        pulse = detect_pulse(data); changed = self.set_status(record, pulse["status"], pulse["attention"], pulse["attentionReason"]); self.persist(); return changed

    def _archive_snapshot(self, snapshot: dict, persist: bool = True) -> None:
        fid = snapshot.get("fabricId")
        if not fid: return
        self.history = [item for item in self.history if item.get("fabricId") != fid]
        self.history.append(dict(snapshot)); self.history = self.history[-MAX_HISTORY:]
        if persist: self.persist()

    def note_exit(self, session: "TerminalSession", exit_code: int | None, reason: str = "process_exit") -> None:
        record = self.records.get(session.id) or self.create(session, {})
        record["closedAt"] = now_ms(); record["exitCode"] = exit_code if isinstance(exit_code, int) else None
        self.set_status(record, "done" if exit_code == 0 else "error", "low" if exit_code == 0 else "high", "completed" if exit_code == 0 else reason)
        self._archive_snapshot(self.public_record(record))

    def note_closed(self, session: "TerminalSession") -> None:
        record = self.records.get(session.id) or self.create(session, {})
        record["closedAt"] = now_ms(); self.set_status(record, "done", "none", "closed_by_user"); self._archive_snapshot(self.public_record(record))

    def remove(self, session_id: str) -> None:
        self.records.pop(session_id, None); self.persist()

    def audit_event(self, action: str, session: "TerminalSession | None" = None, detail: dict | None = None) -> dict:
        record = self.records.get(session.id) if session else None
        item = {"id": str(uuid.uuid4()), "at": now_ms(), "action": normalize_text(action, 120), "sessionId": session.id if session else "", "fabricId": record.get("fabricId", "") if record else "", "name": (record or {}).get("name") or (session.name if session else ""), "detail": detail if isinstance(detail, dict) else {}}
        self.audit.append(item); self.audit = self.audit[-MAX_AUDIT:]; self.persist(); return item

    def recent_audit(self, limit: Any = 80) -> list[dict]:
        safe = max(1, min(int(limit or 80), 200)); return list(reversed(self.audit[-safe:]))

    def recent_history(self, limit: Any = 30) -> list[dict]:
        safe = max(1, min(int(limit or 30), 100)); return list(reversed(self.history[-safe:]))

    def pulse_summary(self, sessions: dict[str, "TerminalSession"]) -> dict:
        counts = {"working": 0, "waiting_input": 0, "blocked": 0, "error": 0, "done": 0, "idle": 0}; attention = []
        rank = {"high": 3, "medium": 2, "low": 1, "none": 0}
        for session in sessions.values():
            item = self.public_session(session); counts[item.get("status", "idle")] = counts.get(item.get("status", "idle"), 0) + 1
            if item.get("attention") != "none": attention.append(item)
        attention.sort(key=lambda x: (rank.get(x.get("attention"), 0), x.get("updatedAt") or 0), reverse=True)
        return {"counts": counts, "attention": attention, "total": len(sessions), "generatedAt": now_ms()}

    def tick(self, sessions: dict[str, "TerminalSession"]) -> list[str]:
        changed = []; ts = now_ms()
        for session in sessions.values():
            record = self.records.get(session.id)
            if not record or record.get("status") in {"waiting_input", "blocked", "error"}: continue
            if record.get("status") == "working" and ts - int(record.get("lastActivityAt") or ts) >= IDLE_AFTER_MS:
                if self.set_status(record, "idle", "none", ""): changed.append(session.id)
        if changed: self.persist()
        return changed

    def history_snapshot(self, fabric_id: str) -> dict | None:
        fid = normalize_text(fabric_id, 120)
        return next((item for item in self.history if item.get("fabricId") == fid), None)

    def restore_spec(self, fabric_id: str, overrides: dict | None = None) -> dict | None:
        snapshot = self.history_snapshot(fabric_id); overrides = overrides or {}
        if not snapshot: return None
        return {"name": normalize_text(overrides.get("name") or snapshot.get("name"), 120), "mission": normalize_text(overrides.get("mission", snapshot.get("mission")), 1000), "project": normalize_text(overrides.get("project", snapshot.get("project")), 240), "cwd": normalize_text(overrides.get("cwd", snapshot.get("cwd")), 2000), "agentType": normalize_text(overrides.get("agentType") or snapshot.get("agentType") or "shell", 80), "tags": normalize_array(list(snapshot.get("tags") or []) + ["resumed"]), "notes": normalize_text(overrides.get("notes", snapshot.get("notes")), 4000), "nextAction": normalize_text(overrides.get("nextAction", snapshot.get("nextAction")), 1000), "parentId": snapshot.get("fabricId", ""), "dependencies": normalize_array(snapshot.get("dependencies") or [], 32), "restoredFromFabricId": snapshot.get("fabricId", "")}

    def resume_brief(self, sessions: dict[str, "TerminalSession"], limit: Any = 12) -> dict:
        rank = {"high": 4, "medium": 3, "low": 2, "none": 1}
        active = [self.public_session(s) for s in sessions.values()]
        active.sort(key=lambda x: (rank.get(x.get("attention"), 0), x.get("lastActivityAt") or 0), reverse=True)
        recent = self.recent_history(limit)
        suggested = next((x.get("id") for x in active if x.get("attention") != "none"), active[0].get("id") if active else None)
        return {"active": active, "recent": recent, "suggestedSessionId": suggested, "nextActions": [{"id": x["id"], "name": x.get("name"), "nextAction": x.get("nextAction")} for x in active if x.get("nextAction")], "interrupted": [x for x in recent if x.get("attentionReason") == "interrupted_restart"], "generatedAt": now_ms()}

    def publish_context(self, data: dict, sessions: dict[str, "TerminalSession"]) -> dict:
        source_id = str(data.get("sourceSessionId") or ""); source = sessions.get(source_id) if source_id else None
        if source_id and not source: raise RuntimeError("source_session_not_found")
        targets = [sid for sid in normalize_array(data.get("targetSessionIds"), 32) if sid in sessions]
        source_record = self.records.get(source.id) if source else None
        packet = {"id": str(uuid.uuid4()), "sourceSessionId": source_id, "sourceFabricId": (source_record or {}).get("fabricId", ""), "sourceName": (source_record or {}).get("name") or (source.name if source else "Aurora"), "targetSessionIds": targets, "kind": normalize_text(data.get("kind") or "note", 80) or "note", "title": normalize_text(data.get("title"), 240), "content": normalize_text(data.get("content"), 16000), "metadata": data.get("metadata") if isinstance(data.get("metadata"), dict) else {}, "createdAt": now_ms()}
        self.context_packets.append(packet); self.context_packets = self.context_packets[-MAX_CONTEXT_PACKETS:]
        self.audit_event("bridge.publish", source, {"packetId": packet["id"], "kind": packet["kind"], "targets": len(targets)}); return packet

    def list_context(self, data: dict) -> list[dict]:
        sid = str(data.get("sessionId") or ""); kind = normalize_text(data.get("kind"), 80); safe = max(1, min(int(data.get("limit") or 50), 120))
        items = [p for p in self.context_packets if (not sid or p.get("sourceSessionId") == sid or sid in (p.get("targetSessionIds") or []) or not p.get("targetSessionIds")) and (not kind or p.get("kind") == kind)]
        return list(reversed(items[-safe:]))

    def get_context(self, packet_id: str) -> dict | None:
        return next((p for p in self.context_packets if p.get("id") == packet_id), None)


@dataclass
class TerminalSession:
    id: str
    name: str
    mission: str
    cwd: str
    cols: int
    rows: int
    created_at: int
    process: asyncio.subprocess.Process
    subscribers: set[WebSocket] = field(default_factory=set)
    buffer: str = ""
    pulse_tail: str = ""
    closed: bool = False
    intentional_close: bool = False
    reader_task: asyncio.Task | None = None
    stderr_task: asyncio.Task | None = None
    ready: asyncio.Future | None = None


sessions: dict[str, TerminalSession] = {}
clients: set[WebSocket] = set()
fabric = SessionFabric()
fabric.finalize_recovery()
_pulse_task: asyncio.Task | None = None
_shutting_down = False


def _default_cwd(value: Any) -> str:
    candidate = pathlib.Path(str(value or USER_TERMINAL_DIR)).expanduser()
    if candidate.is_dir(): return str(candidate)
    USER_TERMINAL_DIR.mkdir(parents=True, exist_ok=True)
    return str(USER_TERMINAL_DIR)


def _shell_for() -> str:
    if os.name == "nt": return os.environ.get("COMSPEC") or "cmd.exe"
    return os.environ.get("SHELL") or "bash"


async def _send(socket: WebSocket, payload: dict) -> None:
    try: await socket.send_json(payload)
    except Exception: pass


async def _broadcast_session(session: TerminalSession, payload: dict) -> None:
    dead = []
    for socket in list(session.subscribers):
        try: await socket.send_json(payload)
        except Exception: dead.append(socket)
    for socket in dead: session.subscribers.discard(socket)


async def _broadcast_all(payload: dict) -> None:
    dead = []
    for socket in list(clients):
        try: await socket.send_json(payload)
        except Exception: dead.append(socket)
    for socket in dead: clients.discard(socket)


async def _send_worker(session: TerminalSession, payload: dict) -> bool:
    if not session.process.stdin or session.process.returncode is not None: return False
    try:
        session.process.stdin.write((json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")); await session.process.stdin.drain(); return True
    except Exception: return False


async def _reader(session: TerminalSession) -> None:
    assert session.process.stdout is not None
    try:
        while True:
            raw = await session.process.stdout.readline()
            if not raw: break
            try: msg = json.loads(raw.decode("utf-8", "replace"))
            except Exception: continue
            kind = msg.get("type")
            if kind == "ready":
                data = msg.get("session") or {}; session.buffer = str(msg.get("output") or "")[-120000:]
                session.cwd = str(data.get("cwd") or session.cwd); session.cols = int(data.get("cols") or session.cols); session.rows = int(data.get("rows") or session.rows)
                if session.ready and not session.ready.done(): session.ready.set_result(True)
            elif kind == "output":
                data = str(msg.get("data") or ""); session.buffer = (session.buffer + data)[-120000:]; session.pulse_tail = (session.pulse_tail + data)[-1800:]
                changed = fabric.note_output(session, session.pulse_tail); await _broadcast_session(session, {"type": "output", "sessionId": session.id, "data": data})
                if changed: await _broadcast_session(session, {"type": "session_updated", "session": fabric.public_session(session)})
            elif kind == "exit":
                session.closed = True; exit_code = msg.get("exitCode")
                if not session.intentional_close: fabric.note_exit(session, exit_code, f"signal_{msg.get('signal')}" if msg.get("signal") else "process_exit")
                await _broadcast_session(session, {"type": "exit", "sessionId": session.id, "exitCode": exit_code, "signal": msg.get("signal"), "session": fabric.public_session(session)})
                sessions.pop(session.id, None); fabric.remove(session.id); return
    finally:
        if session.ready and not session.ready.done(): session.ready.set_exception(RuntimeError("worker_start_failed"))


async def _stderr_reader(session: TerminalSession) -> None:
    if not session.process.stderr: return
    while True:
        line = await session.process.stderr.readline()
        if not line: break
        log.debug("terminal worker %s: %s", session.id, line.decode("utf-8", "replace").rstrip())


async def create_session(data: dict) -> TerminalSession:
    session_id = str(uuid.uuid4()); cwd = _default_cwd(data.get("cwd")); cols = int(data.get("cols") or 80); rows = int(data.get("rows") or 24)
    name = str(data.get("name") or f"terminal-{session_id[:6]}"); mission = str(data.get("mission") or ""); created_at = now_ms()
    spec = {"id": session_id, "name": name, "mission": mission, "cwd": cwd, "cols": cols, "rows": rows, "createdAt": created_at, "shell": _shell_for(), "initialCommand": data.get("command") or data.get("initialCommand") or ""}
    env = os.environ.copy(); env["AURORA_PTY_SPEC"] = json.dumps(spec, ensure_ascii=False); env["AURORA_PTY_STDIO"] = "1"
    if os.name == "nt":
        node = find_node()
        if not node: raise RuntimeError("node_no_disponible_para_conpty")
        command = [node, str(JS_WORKER)]
    else:
        command = [sys.executable, str(PY_WORKER)]
    process = await asyncio.create_subprocess_exec(*command, cwd=str(WORKER_DIR), env=env, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    loop = asyncio.get_running_loop(); session = TerminalSession(session_id, name, mission, cwd, cols, rows, created_at, process, ready=loop.create_future())
    sessions[session_id] = session; fabric.create(session, data); fabric.audit_event("session.create", session, {"project": data.get("project") or "", "agentType": data.get("agentType") or "shell", "workerPid": process.pid})
    session.reader_task = asyncio.create_task(_reader(session), name=f"terminal:{session_id}:stdout"); session.stderr_task = asyncio.create_task(_stderr_reader(session), name=f"terminal:{session_id}:stderr")
    try: await asyncio.wait_for(session.ready, 3.0)
    except Exception:
        sessions.pop(session_id, None); fabric.remove(session_id)
        if process.returncode is None: process.terminate()
        raise RuntimeError("worker_start_timeout")
    return session


async def _close_session(session: TerminalSession, *, reason: str = "user") -> None:
    if session.closed: return
    session.intentional_close = True; fabric.audit_event("session.close", session, {"reason": reason}); fabric.note_closed(session)
    await _broadcast_session(session, {"type": "closed", "sessionId": session.id, "session": fabric.public_session(session)})
    await _send_worker(session, {"type": "close"})
    try: await asyncio.wait_for(session.process.wait(), 1.5)
    except asyncio.TimeoutError:
        if session.process.returncode is None: session.process.terminate()
        try: await asyncio.wait_for(session.process.wait(), 1.0)
        except asyncio.TimeoutError:
            if session.process.returncode is None: session.process.kill()
    sessions.pop(session.id, None); fabric.remove(session.id)


async def _pulse_loop() -> None:
    while True:
        await asyncio.sleep(5)
        for sid in fabric.tick(sessions):
            session = sessions.get(sid)
            if session: await _broadcast_session(session, {"type": "session_updated", "session": fabric.public_session(session)})


async def start_terminal_runtime() -> None:
    global _pulse_task, _shutting_down
    _shutting_down = False
    if _pulse_task is None or _pulse_task.done(): _pulse_task = asyncio.create_task(_pulse_loop(), name="terminal:pulse")
    log.info("Terminal runtime integrado en ws://127.0.0.1:7779/terminal/ws")


async def shutdown_terminal_runtime() -> None:
    global _pulse_task, _shutting_down
    _shutting_down = True
    if _pulse_task:
        _pulse_task.cancel()
        try: await _pulse_task
        except BaseException: pass
        _pulse_task = None
    await asyncio.gather(*[_close_session(s, reason="aurora_shutdown") for s in list(sessions.values())], return_exceptions=True)
    fabric.persist()


async def _handle(socket: WebSocket, msg: dict) -> None:
    kind = msg.get("type"); request_id = msg.get("requestId")
    if kind == "health":
        await _send(socket, {"type": "health", "requestId": request_id, "ok": True, "runtimeVersion": RUNTIME_VERSION, "persistentWorkers": False, "sessions": len(sessions), "workers": len(sessions), "legacy": {"configured": False, "connected": False, "imported": 0, "inspector": False, "inspectorSeq": 0}, "runtimeDir": str(USER_TERMINAL_DIR), "uptimeMs": round((time.monotonic() - STARTED_AT) * 1000)}); return
    if kind == "list": await _send(socket, {"type": "list", "requestId": request_id, "sessions": [fabric.public_session(s) for s in sessions.values()]}); return
    if kind == "pulse": await _send(socket, {"type": "pulse", "requestId": request_id, **fabric.pulse_summary(sessions)}); return
    if kind == "history": await _send(socket, {"type": "history", "requestId": request_id, "sessions": fabric.recent_history(msg.get("limit"))}); return
    if kind == "audit": await _send(socket, {"type": "audit", "requestId": request_id, "events": fabric.recent_audit(msg.get("limit"))}); return
    if kind == "resume": await _send(socket, {"type": "resume", "requestId": request_id, **fabric.resume_brief(sessions, msg.get("limit"))}); return
    if kind == "context_list": await _send(socket, {"type": "context_list", "requestId": request_id, "packets": fabric.list_context(msg)}); return
    if kind == "context_get":
        packet = fabric.get_context(str(msg.get("packetId") or ""))
        if not packet: raise RuntimeError("context_not_found")
        await _send(socket, {"type": "context_get", "requestId": request_id, "packet": packet}); return
    if kind == "context_publish":
        packet = fabric.publish_context(msg, sessions); await _broadcast_all({"type": "context_published", "requestId": request_id, "packet": packet}); return
    if kind == "fleet_list":
        groups: dict[str, list] = {}
        for session in sessions.values():
            item = fabric.public_session(session); groups.setdefault(item.get("fleetId") or "unassigned", []).append(item)
        await _send(socket, {"type": "fleet_list", "requestId": request_id, "fleets": [{"fleetId": fid, "sessions": items, "total": len(items)} for fid, items in groups.items()]}); return
    if kind == "fleet_launch":
        spec = msg.get("spec") if isinstance(msg.get("spec"), dict) else {}; definitions = list(spec.get("sessions") or [])[:24]
        if not definitions: raise RuntimeError("fleet_sessions_required")
        fleet_id = normalize_text(spec.get("id") or f"fleet-{now_ms()}-{uuid.uuid4().hex[:5]}", 120); created = []; by_key = {}
        try:
            for index, definition in enumerate(definitions):
                definition = definition if isinstance(definition, dict) else {}; key = str(definition.get("key") or definition.get("role") or f"session-{index+1}")[:120]
                deps = [by_key[str(dep)]["id"] for dep in definition.get("dependsOn") or [] if str(dep) in by_key]
                item_data = {**definition, "name": definition.get("name") or key, "mission": definition.get("mission") or spec.get("mission") or "", "project": definition.get("project") or spec.get("project") or "", "cwd": definition.get("cwd") or spec.get("cwd") or "", "agentType": definition.get("agentType") or "shell", "role": definition.get("role") or key, "fleetId": fleet_id, "dependencies": deps, "tags": normalize_array(list(spec.get("tags") or []) + list(definition.get("tags") or []) + ["fleet"]), "cols": definition.get("cols") if isinstance(definition.get("cols"), int) else 80, "rows": definition.get("rows") if isinstance(definition.get("rows"), int) else 24}
                session = await create_session(item_data); session.subscribers.add(socket); public = fabric.public_session(session); created.append(public); by_key[key] = public
            fabric.audit_event("fleet.launch", None, {"fleetId": fleet_id, "sessions": len(created), "name": str(spec.get("name") or "")})
            await _send(socket, {"type": "fleet_launched", "requestId": request_id, "fleetId": fleet_id, "name": str(spec.get("name") or fleet_id), "sessions": created}); return
        except Exception:
            await asyncio.gather(*[_close_session(sessions[item["id"]], reason="fleet_launch_rollback") for item in created if item.get("id") in sessions], return_exceptions=True); raise
    if kind == "fleet_close":
        if msg.get("confirm") != "CLOSE_FLEET": raise RuntimeError("fleet_close_confirmation_required")
        fleet_id = str(msg.get("fleetId") or ""); targets = [s for s in list(sessions.values()) if fabric.public_session(s).get("fleetId") == fleet_id]; ids = [s.id for s in targets]
        await asyncio.gather(*[_close_session(s, reason="fleet_close") for s in targets], return_exceptions=True); await _send(socket, {"type": "fleet_closed", "requestId": request_id, "fleetId": fleet_id, "closed": len(ids), "sessionIds": ids}); return
    if kind == "read_tail":
        session = sessions.get(str(msg.get("sessionId") or ""));
        if not session or session.closed: raise RuntimeError("session_not_found")
        chars = max(200, min(int(msg.get("chars") or 12000), 120000)); await _send(socket, {"type": "read_tail", "requestId": request_id, "sessionId": session.id, "data": session.buffer[-chars:], "chars": min(chars, len(session.buffer)), "session": fabric.public_session(session)}); return
    if kind == "restore":
        spec = fabric.restore_spec(str(msg.get("fabricId") or ""), msg.get("overrides") if isinstance(msg.get("overrides"), dict) else {})
        if not spec: raise RuntimeError("recall_snapshot_not_found")
        session = await create_session(spec); session.subscribers.add(socket); fabric.audit_event("recall.restore", session, {"restoredFromFabricId": spec.get("restoredFromFabricId")}); await _send(socket, {"type": "restored", "requestId": request_id, "restoredFromFabricId": spec.get("restoredFromFabricId"), **fabric.public_session(session), "output": session.buffer}); return
    if kind == "create":
        session = await create_session(msg); session.subscribers.add(socket); await _send(socket, {"type": "created", "requestId": request_id, **fabric.public_session(session), "output": session.buffer}); return
    session = sessions.get(str(msg.get("sessionId") or "")) if msg.get("sessionId") else None
    if kind == "attach":
        if not session or session.closed: raise RuntimeError("session_not_found")
        session.subscribers.add(socket); await _send(socket, {"type": "attached", "requestId": request_id, **fabric.public_session(session), "output": session.buffer}); return
    if kind == "update":
        if not session or session.closed: raise RuntimeError("session_not_found")
        fabric.update(session, msg.get("patch") if isinstance(msg.get("patch"), dict) else {}); payload = {"type": "session_updated", "requestId": request_id, "session": fabric.public_session(session)}; await _broadcast_session(session, payload)
        if socket not in session.subscribers: await _send(socket, payload)
        return
    if kind == "input":
        if not session or session.closed: return
        session.pulse_tail = ""; changed = fabric.note_input(session); await _send_worker(session, {"type": "input", "data": str(msg.get("data") or "")})
        if changed: await _broadcast_session(session, {"type": "session_updated", "session": fabric.public_session(session)})
        return
    if kind == "resize":
        if not session or session.closed: return
        if isinstance(msg.get("cols"), int): session.cols = msg["cols"]
        if isinstance(msg.get("rows"), int): session.rows = msg["rows"]
        await _send_worker(session, {"type": "resize", "cols": session.cols, "rows": session.rows}); return
    if kind == "panic":
        if msg.get("confirm") != "PANIC": raise RuntimeError("panic_confirmation_required")
        ids = list(sessions); await asyncio.gather(*[_close_session(s, reason="panic") for s in list(sessions.values())], return_exceptions=True); await _send(socket, {"type": "panic", "requestId": request_id, "closed": len(ids), "sessionIds": ids}); return
    if kind == "close":
        if not session:
            raise RuntimeError("session_not_found")
        await _close_session(session)
        await _send(socket, {"type": "closed", "requestId": request_id, "sessionId": session.id})
        return


@websocket("/terminal/ws")
async def terminal_ws(socket: WebSocket) -> None:
    await socket.accept(); clients.add(socket)
    try:
        while True:
            msg = await socket.receive_json()
            if not isinstance(msg, dict): continue
            try: await _handle(socket, msg)
            except Exception as exc: await _send(socket, {"type": "error", "requestId": msg.get("requestId"), "error": str(exc), "sessionId": msg.get("sessionId")})
    except Exception:
        pass
    finally:
        clients.discard(socket)
        for session in sessions.values(): session.subscribers.discard(socket)


TERMINAL_ROUTES = [terminal_ws]

"""Crash-resistant background jobs. Each job has a detached, independent Python
supervisor; the Aurora server and Pi/Node host are only clients of this ledger.
All mutations and completion events use the existing SQLite outbox database.
"""
from __future__ import annotations

import json
from contextlib import contextmanager
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pi_tools import bg_notifications

try:
    import psutil
except ImportError:
    psutil = None

ROOT = Path(__file__).resolve().parents[2]
LOG_DIR = ROOT / ".aurora-state" / "bg-logs"
LOG_LIMIT = 256 * 1024
MAX_FINISHED = 200
FINISHED_TTL = 7 * 86400
DB = bg_notifications.DB


@contextmanager
def _db():
    with bg_notifications._db() as db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS bg_jobs (
        task_id TEXT PRIMARY KEY, owner TEXT NOT NULL, command TEXT NOT NULL,
        conversation_url TEXT, status TEXT NOT NULL, started REAL NOT NULL,
        finished REAL, exit_code INTEGER, runner_pid INTEGER, runner_birth REAL,
        pid INTEGER, pid_birth REAL, log_path TEXT NOT NULL,
        base_offset INTEGER NOT NULL DEFAULT 0,
        cancel_requested INTEGER NOT NULL DEFAULT 0, error TEXT
    )""")
        db.execute("CREATE INDEX IF NOT EXISTS bg_jobs_owner ON bg_jobs(owner, started DESC)")
        yield db


def _birth(pid):
    if not pid or psutil is None:
        return None
    try:
        return psutil.Process(int(pid)).create_time()
    except (psutil.NoSuchProcess, psutil.AccessDenied, ValueError):
        return None


def _alive(pid, birth):
    if not pid or birth is None:
        return False
    current = _birth(pid)
    return current is not None and abs(current - birth) < 0.1


def _conversation_url(url):
    if not url:
        return None
    p = urlsplit(str(url))
    if p.scheme != "https" or p.hostname != "chatgpt.com" or p.port not in (None, 443) or p.username or p.password or not p.path.startswith("/c/"):
        raise ValueError("Use an exact https://chatgpt.com/c/... test conversation URL")
    if not p.path[3:].strip("/") or "/" in p.path[3:].strip("/"):
        raise ValueError("Invalid ChatGPT conversation ID")
    return f"https://chatgpt.com{p.path.rstrip('/')}"


def _owned(db, task_id, owner):
    row = db.execute("SELECT * FROM bg_jobs WHERE task_id=?", (task_id,)).fetchone()
    if row is None:
        raise LookupError("Unknown background task")
    if not owner or row["owner"] != owner:
        raise PermissionError("task ownership mismatch")
    return row


def _public(row, detail=False):
    result = {
        "taskId": row["task_id"], "pid": row["pid"], "runnerPid": row["runner_pid"],
        "startedAt": int(row["started"] * 1000),
        "finishedAt": int(row["finished"] * 1000) if row["finished"] else None,
        "elapsedMs": int(((row["finished"] or time.time()) - row["started"]) * 1000),
        "status": row["status"], "exitCode": row["exit_code"],
    }
    if detail:
        result.update(command=row["command"], logPath=row["log_path"],
                      truncated=row["base_offset"] > 0, error=row["error"])
    return result


def _finish(db, task_id, status, code, error=None):
    # Single SQLite transaction: terminal state and exactly one outbox event.
    db.execute("BEGIN IMMEDIATE")
    try:
        row = db.execute("SELECT * FROM bg_jobs WHERE task_id=?", (task_id,)).fetchone()
        if row is None or row["status"] in ("finished", "killed", "failed", "interrupted"):
            db.commit()
            return False
        when = time.time()
        db.execute("UPDATE bg_jobs SET status=?, exit_code=?, finished=?, error=? WHERE task_id=?",
                   (status, code, when, error, task_id))
        payload = {"taskId": task_id, "sessionKey": row["owner"],
                   "status": status, "exitCode": code, "finishedAt": int(when * 1000),
                   "startedAt": int(row["started"] * 1000),
                   "conversationUrl": row["conversation_url"]}
        db.execute("""INSERT OR IGNORE INTO completions
                   (task_id, session_key, payload, created) VALUES (?,?,?,?)""",
                   (task_id, row["owner"], json.dumps(payload), when))
        db.commit()
        return True
    except BaseException:
        db.rollback()
        raise


def _prune(db):
    now = time.time()
    rows = db.execute("""SELECT task_id, log_path, finished FROM bg_jobs
        WHERE finished IS NOT NULL ORDER BY finished DESC""").fetchall()
    for idx, row in enumerate(rows):
        if idx < MAX_FINISHED and now - row["finished"] < FINISHED_TTL:
            continue
        # Do not lose completion records which were not delivered/acknowledged.
        outstanding = db.execute(
            "SELECT 1 FROM completions WHERE task_id=? AND delivered IS NULL",
            (row["task_id"],)).fetchone()
        if outstanding:
            continue
        with db:
            db.execute("DELETE FROM bg_jobs WHERE task_id=?", (row["task_id"],))
        try:
            Path(row["log_path"]).unlink(missing_ok=True)
        except OSError:
            pass


def start(command, owner, conversation_url=None):
    if not isinstance(command, str) or not command.strip():
        raise ValueError("command required")
    if len(command) > 200_000:
        raise ValueError("command exceeds 200KB")
    if not owner or owner == "anon":
        raise PermissionError("stable session owner required")
    url = _conversation_url(conversation_url)
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    task_id = "bg_" + str(uuid.uuid4())
    path = LOG_DIR / (task_id + ".log")
    path.touch(mode=0o600, exist_ok=False)
    now = time.time()
    with _db() as db:
        db.execute("""INSERT INTO bg_jobs
          (task_id,owner,command,conversation_url,status,started,log_path)
          VALUES (?,?,?,?,'starting',?,?)""",
          (task_id, owner, command, url, now, str(path)))
        _prune(db)
    flags = 0
    kw = {"start_new_session": True} if os.name != "nt" else {}
    if os.name == "nt":
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    try:
        proc = subprocess.Popen(
            [sys.executable, str(Path(__file__).resolve()), "worker", task_id],
            cwd=ROOT, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, close_fds=True, creationflags=flags,
            **kw,
        )
    except Exception as exc:
        with _db() as db:
            _finish(db, task_id, "failed", -1, str(exc))
        raise
    with _db() as db:
        db.execute("UPDATE bg_jobs SET runner_pid=?, runner_birth=? WHERE task_id=?",
                   (proc.pid, _birth(proc.pid), task_id))
        row = _owned(db, task_id, owner)
        return _public(row, detail=True)


def _bash():
    configured = os.environ.get("AURORA_PI_BASH")
    paths = [configured] if configured else []
    if os.name == "nt":
        paths.extend([str(Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Git/bin/bash.exe"),
                      "C:/Program Files/Git/usr/bin/bash.exe"])
    else:
        paths.extend(["/bin/bash", "/usr/bin/bash"])
    for path in paths:
        if path and Path(path).is_file():
            return path
    found = shutil.which("bash")
    if found:
        return found
    raise RuntimeError("Git Bash not installed or AURORA_PI_BASH missing")


def _log_chunk(task_id, chunk):
    if not chunk:
        return
    path = LOG_DIR / (task_id + ".log")
    try:
        old = path.read_bytes()
    except FileNotFoundError:
        old = b""
    new = old + chunk
    cut = max(0, len(new) - LOG_LIMIT)
    if cut:
        new = new[cut:]
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(new)
    os.replace(tmp, path)
    if cut:
        with _db() as db:
            db.execute("UPDATE bg_jobs SET base_offset=base_offset+? WHERE task_id=?", (cut, task_id))


def _terminate(pid, birth):
    if not _alive(pid, birth):
        return False
    if os.name == "nt":
        subprocess.run(["taskkill.exe", "/PID", str(pid), "/T", "/F"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5,
                       check=False)
    else:
        import signal
        try:
            os.killpg(int(pid), signal.SIGKILL)
        except ProcessLookupError:
            pass
    return True


def worker(task_id):
    with _db() as db:
        row = db.execute("SELECT * FROM bg_jobs WHERE task_id=?", (task_id,)).fetchone()
        if row is None or row["status"] not in ("starting", "running"):
            return
        command = row["command"]
    try:
        flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
        proc = subprocess.Popen([_bash(), "-s"], cwd=ROOT, stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                creationflags=flags, start_new_session=os.name != "nt",
                                bufsize=0)
        with _db() as db:
            db.execute("""UPDATE bg_jobs SET status='running',pid=?,pid_birth=?
                       WHERE task_id=? AND status='starting'""",
                       (proc.pid, _birth(proc.pid), task_id))
        proc.stdin.write(command.encode("utf-8"))
        proc.stdin.close()
        def read_output():
            try:
                while True:
                    chunk = proc.stdout.read(8192)
                    if not chunk:
                        break
                    _log_chunk(task_id, chunk)
            except Exception as exc:
                _log_chunk(task_id, ("[output error: " + str(exc) + "]").encode())
        reader = threading.Thread(target=read_output, daemon=True)
        reader.start()
        cancelled = False
        while proc.poll() is None:
            with _db() as db:
                row = db.execute("SELECT cancel_requested FROM bg_jobs WHERE task_id=?", (task_id,)).fetchone()
            if row and row["cancel_requested"]:
                cancelled = True
                _terminate(proc.pid, _birth(proc.pid))
                break
            time.sleep(0.3)
        try:
            code = proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            code = -9
        reader.join(timeout=3)
        with _db() as db:
            _finish(db, task_id, "killed" if cancelled else "finished", code)
    except BaseException as exc:
        with _db() as db:
            _finish(db, task_id, "failed", -1, str(exc))


def _refresh(db, row):
    if row["status"] not in ("starting", "running"):
        return row
    # Never label a live child as interrupted just because Node/Aurora died.
    if row["runner_birth"] is None or _alive(row["runner_pid"], row["runner_birth"]):
        return row
    if _alive(row["pid"], row["pid_birth"]):
        return row  # supervisor loss: child still alive; exit code unknown
    # A disappeared supervisor and child cannot report a trustworthy exit code.
    if time.time() - row["started"] > 2:
        _finish(db, row["task_id"], "interrupted", None, "supervisor disappeared")
        return db.execute("SELECT * FROM bg_jobs WHERE task_id=?", (row["task_id"],)).fetchone()
    return row


def listing(owner=None):
    with _db() as db:
        query = "SELECT * FROM bg_jobs"
        args = ()
        if owner:
            query += " WHERE owner=?"
            args = (owner,)
        query += " ORDER BY started DESC LIMIT 200"
        rows = db.execute(query, args).fetchall()
        result = []
        for row in rows:
            row = _refresh(db, row)
            result.append(_public(row, detail=bool(owner)))
        return {"tasks": result}


def status(task_id=None, owner=None):
    if not task_id:
        if not owner:
            raise PermissionError("owner required")
        return listing(owner)
    with _db() as db:
        row = _owned(db, task_id, owner)
        return _public(_refresh(db, row), detail=True)


def output(task_id, owner, offset=0):
    with _db() as db:
        row = _refresh(db, _owned(db, task_id, owner))
        start = row["base_offset"]
        try:
            data = Path(row["log_path"]).read_bytes()
        except FileNotFoundError:
            data = b""
        offset = max(start, int(offset or 0))
        relative = min(len(data), max(0, offset - start))
        public = _public(row, detail=True)
        public.update(output=data[relative:].decode("utf-8", errors="replace"),
                      nextOffset=start + len(data), truncated=start > 0 or offset > start + len(data))
        return public


def kill(task_id, owner):
    with _db() as db:
        row = _refresh(db, _owned(db, task_id, owner))
        if row["status"] in ("starting", "running"):
            db.execute("UPDATE bg_jobs SET cancel_requested=1 WHERE task_id=?", (task_id,))
            if not _alive(row["runner_pid"], row["runner_birth"]):
                if row["pid"]:
                    _terminate(row["pid"], row["pid_birth"])
                _finish(db, task_id, "killed", -9)
            db.commit()
            return _public(db.execute('SELECT * FROM bg_jobs WHERE task_id=?', (task_id,)).fetchone(), detail=True)
        return _public(row, detail=True)


def kill_session(owner):
    with _db() as db:
        ids = [r[0] for r in db.execute(
            "SELECT task_id FROM bg_jobs WHERE owner=? AND status IN ('starting','running')",
            (owner,)).fetchall()]
    for task_id in ids:
        kill(task_id, owner)
    return {"sessionKey": owner, "killed": len(ids), "total": len(ids)}


def api(message):
    method = message.get("method")
    owner = str(message.get("sessionKey") or "")
    task_id = str(message.get("taskId") or "")
    if method == "bg_start":
        return start(message.get("command"), owner, message.get("conversationUrl"))
    if method == "bg_list":
        return listing()
    if method == "process_status":
        return status(task_id or None, owner)
    if method == "process_output":
        return output(task_id, owner, message.get("offset", 0))
    if method == "process_kill":
        return kill(task_id, owner)
    if method == "process_kill_session":
        return kill_session(owner)
    raise ValueError("unknown bg method")


if __name__ == "__main__":
    # Access the package version for consistent shared module state.
    if __package__ in (None, ""):
        from pi_tools import bg_jobs as module
    else:
        module = sys.modules[__name__]
    if len(sys.argv) > 2 and sys.argv[1] == "worker":
        module.worker(sys.argv[2])
    elif len(sys.argv) > 1 and sys.argv[1] == "api":
        try:
            print(json.dumps({"ok": True, "result": module.api(json.load(sys.stdin))}))
        except Exception as exc:
            print(json.dumps({"ok": False, "error": str(exc)}))
            sys.exit(1)

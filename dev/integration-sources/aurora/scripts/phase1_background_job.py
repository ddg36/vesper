"""Single-process, durable Phase 1 test jobs; reuse Aurora's existing CDP receipt.

No daemon, service restart, token access, log forwarding, or repeated delivery.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import time
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
JOBS = ROOT / ".aurora-state" / "phase1-jobs"
CHAT_URL = "https://chatgpt.com/c/6af48f3b-b780-83e8-9cf9-35128bfda9b5"
MAX_LOG = 32_768
WAIT_FOR_CHAT_SECONDS = 900


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def state_path(job):
    if not job or len(job) > 64 or any(c not in "abcdefghijklmnopqrstuvwxyz0123456789-" for c in job):
        raise ValueError("Invalid job identifier")
    return JOBS / (job + ".json")


def load(job):
    return json.loads(state_path(job).read_text(encoding="utf-8"))


def save(job, state):
    path = state_path(job)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temp, path)


def command(kind):
    if kind == "smoke":
        return [sys.executable, "-c", "import time; time.sleep(3)"]
    rust = "cd /mnt/c/Users/Administrator/Downloads/core_instruction/vesper && "
    if kind == "mobile":
        test = "cargo test --manifest-path crate/Cargo.toml --offline --bin vesper mobile -- --test-threads=2"
    elif kind == "security":
        test = "cargo test --manifest-path crate/Cargo.toml --offline --bin vesper api:: -- --test-threads=2"
    elif kind == "focused":
        cmd = "cargo test --manifest-path crate/Cargo.toml --offline --bin vesper "
        test = (cmd + "mobile_websocket_rejects_missing_grant_and_closes_after_revoke -- --test-threads=1"
                + " && " + cmd + "mobile_pair_redeem_guesses_return_http_429_after_limit -- --test-threads=1")
    else:
        raise ValueError("Unsupported job kind")
    return ["wsl.exe", "-d", "Debian", "--", "bash", "-lc", rust + test]


def start(job, kind):
    JOBS.mkdir(parents=True, exist_ok=True)
    path = state_path(job)
    state = {
        "id": job, "kind": kind, "status": "queued", "pid": None,
        "worker_pid": None, "started_at": now(), "finished_at": None,
        "exit_code": None, "log": str(JOBS / (job + ".log")),
        "delivery": "pending", "delivery_attempts": 0, "notice_count": 0,
    }
    try:
        with path.open("x", encoding="utf-8") as out:
            json.dump(state, out)
    except FileExistsError:
        print(json.dumps({"created": False, "state": load(job)}, ensure_ascii=False))
        return
    kwargs = {
        "stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL, "close_fds": True,
    }
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    try:
        worker = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "run", job], **kwargs)
        state["worker_pid"] = worker.pid
        # Only the worker writes state after it begins; avoid overwriting it here.
    except Exception as exc:
        state.update(status="launch_failed", finished_at=now(), error=type(exc).__name__)
        save(job, state)
    print(json.dumps({"created": True, "job": job, "worker_pid": state["worker_pid"]}))


def notify_once(job, state):
    if state["kind"] == "smoke":
        state.update(delivery="confirmed_mock", delivery_attempts=1, notice_count=1, notified_at=now())
        save(job, state)
        return

    # The current ChatGPT response must have finished. No sending while a
    # Stop button or unsent composer exists. This is only an idle check, not
    # evidence that the user has read or acted on the message.
    import mobile_phase_queue as cdp
    cdp.CHAT_URL = CHAT_URL
    deadline = time.monotonic() + WAIT_FOR_CHAT_SECONDS
    stable_id = None
    stable_count = 0
    while time.monotonic() < deadline:
        try:
            pages = cdp.targets()
            chat = next(p for p in pages if p.get("type") == "page"
                        and p.get("url", "").split("?", 1)[0] == CHAT_URL)
            hub = next(p for p in pages if p.get("type") == "service_worker"
                       and p.get("url", "").startswith("chrome-extension://"
                         + cdp.EXTENSION_ID + "/background.js"))
            snap = cdp.snapshot(chat)
            # Never send into this chat until the exact final Phase 1
            # completion marker is present and generation has stopped.
            end = snap["assistantText"].strip().splitlines()[-1].strip(' `"') if snap["assistantText"].strip() else ""
            finished_turn = end in ("AURORA_PHASE_BLOCKED:1:e9f726b7bd49",
                                    "AURORA_PHASE_DONE:1:e9f726b7bd49")
            if snap["stop"] or snap["composerLength"] or not finished_turn:
                stable_id = None
                stable_count = 0
            else:
                current = snap["assistantId"]
                stable_count = stable_count + 1 if current == stable_id else 1
                stable_id = current
            if stable_count >= 3:
                tab = cdp.rpc(hub, "chrome.tabs.query({}).then(ts=>ts.find(t=>t.url?.startsWith("
                              + json.dumps(CHAT_URL) + "))?.id??-1)", timeout=10)
                if not isinstance(tab, int) or tab < 0:
                    raise RuntimeError("Exact ChatGPT tab not found")
                # The shared phase queue targets a distinct orchestrator chat.
                # Never mutate its state or launch a competing queue.
                message = ("[VESPER_PHASE1_JOB_COMPLETE] " + job
                           + " finished with exit code " + str(state["exit_code"])
                           + ". Result saved in Aurora phase1-jobs/"
                           + job + ".json. This is a single job completion notification.")
                # Persist the attempt BEFORE calling the CDP sender.
                # Ambiguous ACK is never retried, even after process death.
                state.update(delivery="attempting", delivery_attempts=1, notice_count=1,
                             notified_at=now())
                save(job, state)
                try:
                    result = cdp.send_via_aurora(hub, tab, message, "phase1-job-" + job)
                    state["delivery"] = "confirmed" if result.get("ok") else "unconfirmed"
                    if not result.get("ok"):
                        state["delivery_error"] = str(result.get("error", "unknown"))[:160]
                except Exception as exc:
                    state.update(delivery="unconfirmed", delivery_error=type(exc).__name__)
                save(job, state)
                return
        except Exception:
            stable_id = None
            stable_count = 0
        time.sleep(10)
    state.update(delivery="unavailable", delivery_error="Chat/CDP not confirmed idle in time")
    save(job, state)


def run(job):
    state = load(job)
    if state["status"] != "queued":
        return
    argv = command(state["kind"])
    state["status"] = "running"
    state["worker_pid"] = os.getpid()
    log = Path(state["log"])
    log.touch(exist_ok=True)
    save(job, state)
    try:
        with subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as proc:
            state["pid"] = proc.pid
            save(job, state)
            tail = b""
            while True:
                chunk = proc.stdout.read1(4096)
                if not chunk:
                    break
                tail = (tail + chunk)[-MAX_LOG:]
                log.write_bytes(tail)
            result = proc.wait()
        state.update(status="finished", finished_at=now(), exit_code=result)
    except Exception as exc:
        state.update(status="failed", finished_at=now(), exit_code=-1,
                     error=type(exc).__name__)
    save(job, state)
    notify_once(job, state)


def main():
    if len(sys.argv) < 3:
        raise SystemExit("usage: phase1_background_job.py start <id> <smoke|mobile|security> | run <id> | status <id>")
    op, job = sys.argv[1:3]
    if op == "start":
        if len(sys.argv) != 4:
            raise SystemExit("Specify job kind")
        start(job, sys.argv[3])
    elif op == "run":
        run(job)
    elif op == "status":
        print(json.dumps(load(job), ensure_ascii=False, indent=2))
    else:
        raise SystemExit("Unknown operation")


if __name__ == "__main__":
    main()

"""Durable, owner-scoped completion outbox with leased delivery attempts."""
from contextlib import contextmanager
import json
import sqlite3
import time
from pathlib import Path

DB = Path(__file__).resolve().parents[2] / ".aurora-state" / "databases" / "bg-notifications.sqlite3"


@contextmanager
def _db():
    DB.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB, timeout=10)
    try:
        db.execute("PRAGMA busy_timeout=10000")
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("""CREATE TABLE IF NOT EXISTS completions (
            task_id TEXT PRIMARY KEY, session_key TEXT NOT NULL,
            payload TEXT NOT NULL, created REAL NOT NULL, delivered REAL)""")
        cols = {r[1] for r in db.execute("PRAGMA table_info(completions)")}
        for name, sql in (
            ("delivery_lease", "REAL"),
            ("next_attempt", "REAL NOT NULL DEFAULT 0"),
            ("attempts", "INTEGER NOT NULL DEFAULT 0"),
            ("submission_attempted", "INTEGER NOT NULL DEFAULT 0"),
            ("last_error", "TEXT"),
        ):
            if name not in cols:
                db.execute(f"ALTER TABLE completions ADD COLUMN {name} {sql}")
        db.execute("CREATE INDEX IF NOT EXISTS completions_delivered ON completions(delivered, created)")
        yield db
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


def record_completion(task):
    task_id = str(task.get("taskId") or "")
    if not task_id:
        raise ValueError("taskId required")
    with _db() as db:
        db.execute("""INSERT OR IGNORE INTO completions
            (task_id,session_key,payload,created) VALUES (?,?,?,?)""",
            (task_id, str(task.get("sessionKey") or "anon"),
             json.dumps(task, ensure_ascii=False), time.time()))


def pending(session_key=None, limit=100):
    with _db() as db:
        if session_key is None:
            rows = db.execute("""SELECT payload FROM completions
                WHERE delivered IS NULL ORDER BY created LIMIT ?""", (limit,)).fetchall()
        else:
            rows = db.execute("""SELECT payload FROM completions
                WHERE delivered IS NULL AND session_key=? ORDER BY created LIMIT ?""",
                (session_key, limit)).fetchall()
        return [json.loads(row[0]) for row in rows]


def acknowledge(task_id, session_key):
    if not session_key or session_key == "anon":
        return False
    with _db() as db:
        cursor = db.execute("""UPDATE completions SET delivered=?, delivery_lease=NULL,
            last_error=NULL, next_attempt=0
            WHERE task_id=? AND session_key=? AND delivered IS NULL""",
            (time.time(), task_id, session_key))
        return cursor.rowcount == 1


def claim_deliveries(limit=4):
    """Atomically lease only completions explicitly bound to a ChatGPT conversation."""
    now = time.time()
    with _db() as db:
        db.execute("BEGIN IMMEDIATE")
        # Ignore manual-only entries in SQL, otherwise >100 pending manual
        # events would permanently starve addressed automatic deliveries.
        rows = db.execute("""SELECT task_id, payload, attempts, submission_attempted FROM completions
            WHERE delivered IS NULL AND json_valid(payload)
            AND COALESCE(json_extract(payload, '$.conversationUrl'), '') <> ''
            AND (delivery_lease IS NULL OR delivery_lease<?)
            AND next_attempt <= ? ORDER BY created LIMIT 100""",
            (now, now)).fetchall()
        claimed = []
        urls = set()
        for task_id, raw, attempts, submission_attempted in rows:
            try:
                payload = json.loads(raw)
                url = payload.get("conversationUrl")
            except (TypeError, ValueError):
                continue
            if not url or url in urls:
                continue
            changed = db.execute("""UPDATE completions
                SET delivery_lease=?, attempts=attempts+1
                WHERE task_id=? AND delivered IS NULL
                AND (delivery_lease IS NULL OR delivery_lease<?)""",
                (now + 75, task_id, now))
            if changed.rowcount:
                claimed.append((payload, attempts + 1, bool(submission_attempted)))
                urls.add(url)
                if len(claimed) >= limit:
                    break
        # Bound acknowledged history without ever expiring unacknowledged work.
        db.execute("""DELETE FROM completions WHERE task_id IN
            (SELECT task_id FROM completions WHERE delivered IS NOT NULL
             AND delivered < ? ORDER BY delivered LIMIT 200)""",
            (now - 7 * 86400,))
        return claimed


def mark_submission_attempted(task_id):
    with _db() as db:
        db.execute("""UPDATE completions SET submission_attempted=1
            WHERE task_id=? AND delivered IS NULL""", (task_id,))


def retry_delivery(task_id, error, attempts):
    delay = min(300, max(15, 10 * 2 ** min(attempts, 5)))
    with _db() as db:
        db.execute("""UPDATE completions
            SET delivery_lease=NULL, next_attempt=?, last_error=?
            WHERE task_id=? AND delivered IS NULL""",
            (time.time() + delay, str(error)[:300], task_id))


def delivery_diagnostics(task_id, session_key):
    with _db() as db:
        row = db.execute("""SELECT delivered, attempts, last_error, next_attempt, submission_attempted
            FROM completions WHERE task_id=? AND session_key=?""",
            (task_id, session_key)).fetchone()
        if not row:
            return None
        return {"delivered": row[0], "attempts": row[1],
                "lastError": row[2], "nextAttempt": row[3],
                "submissionAttempted": bool(row[4])}

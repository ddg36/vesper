import argparse
import json
import sqlite3
import sys
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / ".aurora-state" / "databases" / "agents.sqlite3"

def main():
    parser = argparse.ArgumentParser(description="Espera la finalización de una tarea de Aurora y notifica al orquestador")
    parser.add_argument("--task-id", required=True)
    parser.add_argument("--timeout", type=float, default=180.0)
    args = parser.parse_args()

    deadline = time.time() + args.timeout
    last_state = "pending"

    while time.time() < deadline:
        if DB_PATH.exists():
            con = sqlite3.connect(DB_PATH, timeout=5)
            con.row_factory = sqlite3.Row
            try:
                row = con.execute("SELECT * FROM tasks WHERE task_id = ?", (args.task_id,)).fetchone()
                if row:
                    state = row["state"]
                    last_state = state
                    if state in ("completed", "failed"):
                        mode = row["mode"] if "mode" in row.keys() else "agent"
                        parent_id = row["parent_id"] if "parent_id" in row.keys() else "orchestrator"
                        out = {
                            "status": state,
                            "task_id": row["task_id"],
                            "agent_id": row["agent_id"],
                            "mode": mode,
                            "parent_id": parent_id,
                            "output": row["output"],
                            "completed": row["completed"],
                            "notification": (
                                f"[NOTIFICACIÓN] El subagente finalizó su subtarea para el invocador '{parent_id}'."
                                if mode == "subagent"
                                else f"[INFORME] El agente autónomo completó su objetivo."
                            ),
                            "elapsed_s": round(time.time() - (deadline - args.timeout), 2)
                        }
                        print(json.dumps(out, ensure_ascii=False))
                        sys.exit(0)
            finally:
                con.close()
        time.sleep(1.0)

    out = {
        "status": "timed_out",
        "task_id": args.task_id,
        "last_state": last_state,
        "timeout": args.timeout
    }
    print(json.dumps(out, ensure_ascii=False), file=sys.stderr)
    sys.exit(2)

if __name__ == "__main__":
    main()

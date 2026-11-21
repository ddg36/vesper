import argparse
import sys
import time
import sqlite3
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / ".aurora-state" / "databases" / "agents.sqlite3"

def main():
    parser = argparse.ArgumentParser(description="Completa la tarea activa de Aurora")
    parser.add_argument("--task-id", default=None, help="ID específico de la tarea (si se omite, toma la última pendiente)")
    parser.add_argument("--result", default="Verificacion E2E completada con exito en ChatGPT.")
    parser.add_argument("--failed", action="store_true", help="Marcar como fallida en lugar de completada")
    args = parser.parse_args()

    if not DB_PATH.exists():
        print(f"[ERROR] DB no encontrada en {DB_PATH}", file=sys.stderr)
        sys.exit(1)

    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    try:
        if args.task_id:
            row = con.execute(
                "SELECT * FROM tasks WHERE task_id = ? AND state = 'pending'", (args.task_id,)
            ).fetchone()
        else:
            row = con.execute(
                "SELECT * FROM tasks WHERE state = 'pending' ORDER BY created DESC LIMIT 1"
            ).fetchone()

        if not row:
            print("[INFO] No hay tareas pendientes para completar.")
            sys.exit(0)

        task_id = row["task_id"]
        now = time.time()
        parent_id = row["parent_id"] if "parent_id" in row.keys() else "orchestrator"
        mode = row["mode"] if "mode" in row.keys() else "agent"
        new_state = "failed" if args.failed else "completed"

        con.execute(
            "UPDATE tasks SET state = ?, output = ?, completed = ? WHERE task_id = ?",
            (new_state, args.result, now, task_id)
        )
        con.execute(
            "INSERT INTO agent_events (task_id, agent_id, parent_id, event_type, payload, created) VALUES (?,?,?,?,?,?)",
            (task_id, row["agent_id"], parent_id, f"{mode}_{new_state}", args.result, now)
        )

        if mode == "subagent":
            # Evento específico de notificación para el agente padre invocador
            con.execute(
                "INSERT INTO agent_events (task_id, agent_id, parent_id, event_type, payload, created) VALUES (?,?,?,?,?,?)",
                (task_id, row["agent_id"], parent_id, "notify_parent", f"Subagent {task_id} completed for {parent_id}. Output: {args.result}", now)
            )
            con.commit()
            # Attempt delivery after committing; keep the outbox event on failure.
            try:
                import asyncio
                sys.path.insert(0, str(ROOT_DIR / "src"))
                from tools.agent_manager import deliver_subagent_notifications
                delivery = asyncio.run(deliver_subagent_notifications(parent_id))
                print(f"Notification delivery: {delivery}")
            except Exception as exc:
                print(f"Notification remains queued: {exc}", file=sys.stderr)
            print(f"[OK] Subagente {task_id} completó su labor. Completion event queued for the parent agent '{parent_id}'. Output: {args.result}")
        else:
            con.commit()
            print(f"[OK] Agente autónomo {task_id} completó su misión exitosamente. Output: {args.result}")
    except Exception as e:
        print(f"[ERROR] Error al completar: {e}", file=sys.stderr)
        sys.exit(1)
    finally:
        con.close()

if __name__ == "__main__":
    main()

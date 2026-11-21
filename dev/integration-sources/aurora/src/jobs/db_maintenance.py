
import logging

from db.connection import DB_PATH, get_db
from user_paths import load_toml

log = logging.getLogger("aurora.jobs.db")

RETENTION_DEFAULTS = {
    "eventos_per_user": 500,
    "nav_log_per_user": 2000,
    "cloud_agent_turns_per_user": 500,
}


def _retention_limits() -> dict[str, int]:
    configured = load_toml("server.toml").get("retention", {})
    limits: dict[str, int] = {}
    for key, default in RETENTION_DEFAULTS.items():
        try:
            limits[key] = max(100, min(100_000, int(configured.get(key, default))))
        except (TypeError, ValueError):
            limits[key] = default
    return limits


async def _trim_per_user(
    db,
    *,
    table: str,
    limit: int,
    order_by: str,
    condition: str = "1=1",
) -> int:
    async with db.execute(f"SELECT DISTINCT usuario_id FROM {table}") as cursor:
        users = [int(row[0]) for row in await cursor.fetchall()]
    deleted = 0
    for user_id in users:
        cursor = await db.execute(
            f"""DELETE FROM {table} WHERE rowid IN (
                SELECT rowid FROM {table}
                WHERE usuario_id=? AND {condition}
                ORDER BY {order_by} DESC, rowid DESC
                LIMIT -1 OFFSET ?
            )""",
            (user_id, limit),
        )
        deleted += max(0, cursor.rowcount)
    return deleted


async def run_retention(db=None) -> dict[str, int]:
    if db is None:
        db = await get_db()
    limits = _retention_limits()
    deleted = {
        "eventos": await _trim_per_user(
            db, table="eventos", limit=limits["eventos_per_user"], order_by="creado_en"
        ),
        "nav_log": await _trim_per_user(
            db, table="nav_log", limit=limits["nav_log_per_user"], order_by="creado_en"
        ),
        "cloud_agent_turns": await _trim_per_user(
            db,
            table="cloud_agent_turns",
            limit=limits["cloud_agent_turns_per_user"],
            order_by="updated_at",
            condition="status IN ('completed','failed','cancelled')",
        ),
    }
    await db.commit()
    return deleted


async def run_mantenimiento() -> dict:
    db = await get_db()
    antes = DB_PATH.stat().st_size if DB_PATH.exists() else 0
    deleted = await run_retention(db)
    await db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    await db.execute("PRAGMA optimize")
    await db.commit()
    despues = DB_PATH.stat().st_size if DB_PATH.exists() else 0
    log.info("mantenimiento DB: %d → %d bytes; retención=%s", antes, despues, deleted)
    return {"antes": antes, "despues": despues, "retencion": deleted}


async def run_mantenimiento_profundo() -> dict:
    db = await get_db()
    antes = DB_PATH.stat().st_size if DB_PATH.exists() else 0
    await db.commit()
    await db.execute("VACUUM")
    await db.execute("ANALYZE")
    await db.commit()
    despues = DB_PATH.stat().st_size if DB_PATH.exists() else 0
    log.info("mantenimiento profundo (VACUUM+ANALYZE): %d → %d bytes", antes, despues)
    return {"antes": antes, "despues": despues, "recuperado": antes - despues}

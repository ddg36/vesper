from __future__ import annotations

from pathlib import Path

from aurora_files.access import safe
from db.connection import DB_PATH
from db.snapshot import backup_database, stage_restore, validate_database
from user_paths import USER_EXPORTS_DIR, USER_ROOT, USER_STATE_BACKUP_DIR


def private_backup() -> dict:
    result = backup_database(DB_PATH, USER_STATE_BACKUP_DIR / "databases", "aurora")
    return {**result, "location": "private"}


def export_backup() -> dict:
    destination = USER_EXPORTS_DIR / "backups"
    result = backup_database(DB_PATH, destination, "aurora")
    relative = Path(result["path"]).resolve().relative_to(USER_ROOT.resolve()).as_posix()
    return {**result, "path": relative, "location": "export"}


async def resolve_candidate(path: str, usuario_id: int) -> Path:
    candidate = await safe(path, usuario_id)
    if candidate.suffix.lower() not in {".db", ".sqlite", ".sqlite3"}:
        raise ValueError("Selecciona un archivo .db, .sqlite o .sqlite3")
    return candidate


async def validate_candidate(path: str, usuario_id: int) -> dict:
    return validate_database(await resolve_candidate(path, usuario_id))


async def prepare_restore(path: str, usuario_id: int) -> dict:
    return stage_restore(await resolve_candidate(path, usuario_id), DB_PATH)

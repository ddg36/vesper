from __future__ import annotations

import os
import sqlite3
import time
from pathlib import Path

from user_paths import USER_STATE_BACKUP_DIR


REQUIRED_TABLES = {"usuarios", "schema_migrations", "scratchpad_paginas", "scratchpad_estado"}
PENDING_RESTORE_NAME = "restore-pending.sqlite"


def validate_database(path: Path) -> dict:
    path = Path(path).resolve(strict=False)
    if not path.is_file():
        raise ValueError("La copia SQLite no existe")
    try:
        db = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True, timeout=10)
        try:
            integrity = db.execute("PRAGMA integrity_check").fetchone()[0]
            tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            missing = sorted(REQUIRED_TABLES - tables)
            if integrity != "ok":
                raise ValueError(f"integrity_check falló: {integrity}")
            if missing:
                raise ValueError(f"Faltan tablas esenciales: {', '.join(missing)}")
            schema = int(db.execute("SELECT COALESCE(MAX(version),0) FROM schema_migrations").fetchone()[0])
            users = int(db.execute("SELECT COUNT(*) FROM usuarios").fetchone()[0])
            notes = int(db.execute("SELECT COUNT(*) FROM scratchpad_paginas").fetchone()[0])
            blocks = int(db.execute(
                "SELECT COALESCE(SUM(json_array_length(bloques_json)),0) FROM scratchpad_paginas"
            ).fetchone()[0])
        finally:
            db.close()
    except sqlite3.DatabaseError as exc:
        raise ValueError(f"SQLite inválido: {exc}") from exc
    return {
        "ok": True,
        "path": str(path),
        "bytes": path.stat().st_size,
        "schema": schema,
        "users": users,
        "notes": notes,
        "blocks": blocks,
        "integrity": integrity,
    }


def backup_database(source: Path, destination_dir: Path, prefix: str) -> dict:
    source = Path(source).resolve(strict=False)
    destination_dir.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    destination = destination_dir / f"{prefix}-{stamp}-{time.time_ns() % 1_000_000:06d}.sqlite"
    source_db = sqlite3.connect(str(source), timeout=30)
    try:
        target_db = sqlite3.connect(str(destination), timeout=30)
        try:
            source_db.backup(target_db)
        finally:
            target_db.close()
    finally:
        source_db.close()
    result = validate_database(destination)
    try:
        destination.chmod(0o600)
    except OSError:
        pass
    return result


def stage_restore(candidate: Path, database_path: Path) -> dict:
    validation = validate_database(candidate)
    pending = Path(database_path).parent / PENDING_RESTORE_NAME
    temporary = pending.with_suffix(".tmp")
    if temporary.exists():
        temporary.unlink()
    source_db = sqlite3.connect(f"file:{Path(candidate).resolve().as_posix()}?mode=ro", uri=True, timeout=30)
    try:
        target_db = sqlite3.connect(str(temporary), timeout=30)
        try:
            source_db.backup(target_db)
        finally:
            target_db.close()
    finally:
        source_db.close()
    validate_database(temporary)
    os.replace(temporary, pending)
    return {**validation, "pendingPath": str(pending), "restartRequired": True}


def apply_pending_restore(database_path: Path) -> dict | None:
    database_path = Path(database_path).resolve(strict=False)
    pending = database_path.parent / PENDING_RESTORE_NAME
    if not pending.exists():
        return None
    validation = validate_database(pending)
    backup = None
    if database_path.exists():
        backup = backup_database(database_path, USER_STATE_BACKUP_DIR / "databases", "before-restore")
    replacement = database_path.with_suffix(".restore-new")
    if replacement.exists():
        replacement.unlink()
    source_db = sqlite3.connect(f"file:{pending.resolve().as_posix()}?mode=ro", uri=True, timeout=30)
    try:
        target_db = sqlite3.connect(str(replacement), timeout=30)
        try:
            source_db.backup(target_db)
        finally:
            target_db.close()
    finally:
        source_db.close()
    validate_database(replacement)
    os.replace(replacement, database_path)
    for suffix in ("-wal", "-shm"):
        sidecar = Path(str(database_path) + suffix)
        if sidecar.exists():
            sidecar.unlink()
    pending.unlink()
    return {"restored": validation, "backup": backup}

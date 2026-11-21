from __future__ import annotations

import os
import time
from pathlib import Path

from db.connection import DB_PATH
from user_paths import (
    USER_ARTIFACTS_DIR,
    USER_CACHE_DIR,
    USER_EXPORTS_DIR,
    USER_LOG_DIR,
    USER_TEMP_DIR,
)


STORAGE_AREAS = {
    "database": ("Base de datos", DB_PATH, False),
    "assets": ("Recursos", USER_ARTIFACTS_DIR, False),
    "exports": ("Exportaciones", USER_EXPORTS_DIR, False),
    "logs": ("Logs", USER_LOG_DIR, True),
    "cache": ("Caché", USER_CACHE_DIR, True),
    "temp": ("Temporales", USER_TEMP_DIR, True),
}


def tree_stats(path: Path) -> tuple[int, int]:
    if not path.exists():
        return 0, 0
    if path.is_file():
        return path.stat().st_size, 1
    total = files = 0
    stack = [path]
    while stack:
        current = stack.pop()
        try:
            with os.scandir(current) as entries:
                for entry in entries:
                    try:
                        if entry.is_symlink():
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            stack.append(Path(entry.path))
                        elif entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                            files += 1
                    except OSError:
                        continue
        except OSError:
            continue
    return total, files


def storage_summary() -> list[dict]:
    out = []
    for area_id, (label, path, disposable) in STORAGE_AREAS.items():
        size, files = tree_stats(path)
        out.append({
            "id": area_id,
            "label": label,
            "bytes": size,
            "files": files,
            "disposable": disposable,
            "dataClass": "runtime" if disposable else ("user" if area_id in {"database", "assets"} else "export"),
            "policy": "30 días" if area_id == "logs" else ("manual" if disposable else "conservar"),
        })
    return out


def cleanup_candidates(area_id: str, *, max_age_days: int = 30) -> list[Path]:
    if area_id not in {"logs", "cache", "temp"}:
        raise ValueError("Sólo logs, caché y temporales admiten limpieza")
    root = STORAGE_AREAS[area_id][1]
    if not root.exists():
        return []
    cutoff = time.time() - max(1, max_age_days) * 86400
    candidates = []
    for path in root.rglob("*"):
        try:
            if path.is_symlink() or not path.is_file():
                continue
            # Nunca incluir archivos recientes: cachés y temporales pueden
            # estar en uso aunque su área sea descartable.
            if path.stat().st_mtime >= cutoff:
                continue
            candidates.append(path)
        except OSError:
            continue
    return candidates


def cleanup(area_id: str, *, max_age_days: int = 30, execute: bool = False) -> dict:
    root = STORAGE_AREAS.get(area_id, (None, None, None))[1]
    candidates = cleanup_candidates(area_id, max_age_days=max_age_days)
    total = sum(path.stat().st_size for path in candidates if path.exists())
    deleted = 0
    if execute:
        for path in candidates:
            try:
                path.unlink()
                deleted += 1
            except OSError:
                continue
        # Sólo directorios vacíos dentro del área fija; nunca se borra la raíz.
        directories = sorted((p for p in root.rglob("*") if p.is_dir() and not p.is_symlink()), key=lambda p: len(p.parts), reverse=True)
        for directory in directories:
            try:
                directory.rmdir()
            except OSError:
                pass
    return {
        "area": area_id,
        "execute": execute,
        "files": len(candidates),
        "deleted": deleted,
        "bytes": total,
        "maxAgeDays": max_age_days,
    }

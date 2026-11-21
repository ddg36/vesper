
from __future__ import annotations

import os
import pathlib
import platform
import shutil
import sqlite3
import tomllib
from copy import deepcopy


PROJECT_ROOT = pathlib.Path(__file__).resolve().parent.parent


def _absolute(value: str | os.PathLike[str], *, base: pathlib.Path) -> pathlib.Path:
    path = pathlib.Path(value).expanduser()
    if not path.is_absolute():
        path = base / path
    return path.resolve(strict=False)


USER_ROOT = _absolute(
    os.environ.get("AURORA_USER_DIR", PROJECT_ROOT / "user"),
    base=PROJECT_ROOT,
)
AURORA_STATE_ROOT = _absolute(
    os.environ.get("AURORA_STATE_DIR", PROJECT_ROOT / ".aurora-state"),
    base=PROJECT_ROOT,
)

# Estado privado de la aplicación. Estos directorios nunca se montan en el
# proveedor local://; USER_ROOT queda para documentos y exportaciones que el
# usuario desea manipular como archivos.
USER_CONFIG_DIR = AURORA_STATE_ROOT / "config"
USER_DATABASE_DIR = AURORA_STATE_ROOT / "databases"
USER_LOG_DIR = AURORA_STATE_ROOT / "logs"
USER_CACHE_DIR = AURORA_STATE_ROOT / "cache"
USER_TEMP_DIR = AURORA_STATE_ROOT / "tmp"
USER_STATE_BACKUP_DIR = AURORA_STATE_ROOT / "backups"
LEGACY_USER_CONFIG_DIR = USER_ROOT / "config"
LEGACY_USER_DATABASE_DIR = USER_ROOT / "databases"
USER_PI_DIR = USER_ROOT / "pi"
LEGACY_NEXUS_DIR = USER_ROOT / "nexus"
USER_WORKSPACE_DIR = USER_ROOT / "workspace"
USER_VISUALS_DIR = USER_ROOT / "visuals"
USER_EXPORTS_DIR = USER_ROOT / "exports"
USER_ARTIFACTS_DIR = AURORA_STATE_ROOT / "blobs"
USER_TOOL_RESULTS_DIR = USER_ARTIFACTS_DIR / "tool-results"
USER_LAUNCHERS_DIR = USER_ROOT / "launchers"
USER_LAUNCHER_LOG_DIR = USER_LOG_DIR / "launchers"
USER_LAUNCHER_RUNTIME_DIR = USER_ROOT / "runtime" / "launchers"
USER_TERMINAL_DIR = USER_ROOT / "aurora-terminal"


def _merge(base: dict, override: dict) -> dict:
    result = deepcopy(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = _merge(result[key], value)
        else:
            result[key] = deepcopy(value)
    return result


def load_toml(name: str) -> dict:
    data: dict = {}
    for path in (
        PROJECT_ROOT / "config" / name,
        LEGACY_USER_CONFIG_DIR / name,
        USER_CONFIG_DIR / name,
    ):
        if not path.exists():
            continue
        with path.open("rb") as handle:
            parsed = tomllib.load(handle)
        if isinstance(parsed, dict):
            data = _merge(data, parsed)
    return data


def _move_if_absent(source: pathlib.Path, target: pathlib.Path) -> bool:
    if not source.exists() or target.exists():
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(source), str(target))
    return True


def _copy_if_absent(source: pathlib.Path, target: pathlib.Path) -> bool:
    if not source.exists() or target.exists() or not source.is_file():
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)
    return True


def _copy_workspace_if_absent(source: pathlib.Path, target: pathlib.Path, current_wiki: pathlib.Path) -> bool:
    """Copia una sola vez el workspace legacy sin borrar sus fuentes.

    Si ya existe una wiki Aurora fuera de Nexus, gana durante esta migración
    inicial. Después de crear ``target`` nunca se vuelve a sincronizar, para
    no sobrescribir ediciones nuevas en reinicios posteriores.
    """
    if target.exists():
        return False
    staging = target.with_name(target.name + '.migration-tmp')
    if staging.exists():
        shutil.rmtree(staging)
    if source.is_dir():
        shutil.copytree(source, staging)
    else:
        staging.mkdir(parents=True, exist_ok=True)
    if current_wiki.is_dir():
        shutil.copytree(current_wiki, staging / 'wiki', dirs_exist_ok=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    os.replace(staging, target)
    return True


def _backup_sqlite_if_absent(source: pathlib.Path, target: pathlib.Path) -> bool:
    """Migra una DB viva mediante la API backup, incluyendo cambios del WAL."""
    if not source.is_file() or target.exists():
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    staging = target.with_suffix(".migration-tmp")
    if staging.exists():
        staging.unlink()
    source_db = sqlite3.connect(str(source), timeout=30)
    try:
        target_db = sqlite3.connect(str(staging), timeout=30)
        try:
            source_db.backup(target_db)
        finally:
            target_db.close()
    finally:
        source_db.close()
    check_db = sqlite3.connect(f"file:{staging.resolve().as_posix()}?mode=ro", uri=True)
    try:
        integrity = check_db.execute("PRAGMA integrity_check").fetchone()[0]
    finally:
        check_db.close()
    if integrity != "ok":
        staging.unlink(missing_ok=True)
        raise RuntimeError(f"La migración SQLite no superó integrity_check: {integrity}")
    os.replace(staging, target)
    return True


def prepare_user_layout() -> list[tuple[str, str]]:
    moved: list[tuple[str, str]] = []
    migrations = (
        (
            PROJECT_ROOT / "config" / "workspaces.toml",
            USER_CONFIG_DIR / "workspaces.toml",
        ),
        (PROJECT_ROOT / "databases", USER_DATABASE_DIR),
        (PROJECT_ROOT / "deml" / "runtime" / "logs", USER_LOG_DIR),
        (PROJECT_ROOT / "deml" / "personal", USER_VISUALS_DIR),
    )
    for source, target in migrations:
        if _move_if_absent(source, target):
            moved.append((str(source), str(target)))

    legacy_workspaces = (
        LEGACY_NEXUS_DIR / "workspaces" / "aihub",
        PROJECT_ROOT.parent / "nexus" / "workspaces" / "aihub",
    )
    for legacy_workspace in legacy_workspaces:
        if _copy_workspace_if_absent(legacy_workspace, USER_WORKSPACE_DIR, USER_ROOT / "wiki"):
            moved.append((str(legacy_workspace), str(USER_WORKSPACE_DIR)))
            break

    # Las credenciales/configuración antiguas se copian, no se eliminan. La
    # copia mantiene los tokens existentes durante la transición y el árbol
    # user/ queda bloqueado por aurora_files hasta retirar el legado.
    for name in ("service-token.txt", "server.toml", "workspaces.toml"):
        source = LEGACY_USER_CONFIG_DIR / name
        target = USER_CONFIG_DIR / name
        if _copy_if_absent(source, target):
            moved.append((str(source), str(target)))

    # Actualizaciones desde la arquitectura antigua: snapshot consistente,
    # nunca mv/copia cruda. El original queda como respaldo hasta que el
    # propietario decida retirarlo fuera de Aurora.
    state_db = USER_DATABASE_DIR / "aihub.db"
    legacy_db = LEGACY_USER_DATABASE_DIR / "aihub.db"
    if _backup_sqlite_if_absent(legacy_db, state_db):
        moved.append((str(legacy_db), str(state_db)))

    for path in (
        USER_CONFIG_DIR,
        USER_DATABASE_DIR,
        USER_LOG_DIR,
        USER_CACHE_DIR,
        USER_TEMP_DIR,
        USER_STATE_BACKUP_DIR,
        USER_PI_DIR,
        USER_WORKSPACE_DIR,
        USER_VISUALS_DIR,
        USER_EXPORTS_DIR,
        USER_ARTIFACTS_DIR,
        USER_TOOL_RESULTS_DIR,
        USER_LAUNCHERS_DIR,
        USER_LAUNCHER_LOG_DIR,
        USER_LAUNCHER_RUNTIME_DIR,
        USER_TERMINAL_DIR,
    ):
        path.mkdir(parents=True, exist_ok=True)
    return moved


def configured_workspace() -> pathlib.Path:
    cfg = load_toml("workspaces.toml").get("paths", {})
    key = "windows" if platform.system() == "Windows" else "linux"
    raw = os.environ.get("AURORA_WORKSPACE_ROOT") or cfg.get(key)
    # Sin configurar, el workspace vive en user/workspace/: es contenido
    # manipulable por Aurora Files, separado tanto del checkout como del estado
    # legacy de Nexus. Las instalaciones antiguas se copian ahí una sola vez
    # desde prepare_user_layout(), conservando el original como respaldo.
    return _absolute(
        raw or USER_WORKSPACE_DIR,
        base=PROJECT_ROOT,
    )

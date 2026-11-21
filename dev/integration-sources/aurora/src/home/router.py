
from __future__ import annotations

import json
import os
import pathlib
import re
import shutil
import subprocess
import time
from typing import Any
from urllib.parse import urlparse

from litestar import delete, get, patch, post
from litestar.connection import Request
from litestar.exceptions import HTTPException

from db.connection import get_db
from user_paths import USER_LAUNCHERS_DIR, USER_LAUNCHER_LOG_DIR, USER_LAUNCHER_RUNTIME_DIR
from home.capabilities import discover_home_capabilities


MAX_LAUNCHERS = 100
MAX_LOG_BYTES = 2 * 1024 * 1024
MAX_SESSION_PROFILES = 50
MAX_PROFILE_TABS = 80
ALLOWED_TARGETS = {".bat", ".cmd", ".ps1", ".sh", ".exe"}
_running: dict[str, tuple[subprocess.Popen, Any]] = {}


def _bad(detail: str, status: int = 400) -> HTTPException:
    return HTTPException(status_code=status, detail=detail)


def _clean_text(value: Any, field: str, limit: int) -> str:
    text = str(value or "").strip()
    if not text:
        raise _bad(f"{field}: requerido")
    if len(text) > limit:
        raise _bad(f"{field}: máximo {limit} caracteres")
    return text


def _http_url(value: Any, field: str = "url", *, optional: bool = False) -> str | None:
    text = str(value or "").strip()
    if not text and optional:
        return None
    if len(text) > 2048:
        raise _bad(f"{field}: demasiado larga")
    parsed = urlparse(text)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise _bad(f"{field}: usa una URL http(s) completa")
    return text


def _profile_tab(value: Any) -> dict:
    if not isinstance(value, dict):
        raise _bad("tabs: cada pestaña debe ser un objeto")
    url = _http_url(value.get("url"), "tabs.url")
    split_id = value.get("splitViewId")
    return {
        "url": url,
        "title": str(value.get("title") or url)[:240],
        "favIconUrl": str(value.get("favIconUrl") or "")[:2048],
        "splitViewId": int(split_id) if isinstance(split_id, int) else -1,
    }


def _profile_tabs(value: Any) -> list[dict]:
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > MAX_PROFILE_TABS:
        raise _bad(f"tabs: máximo {MAX_PROFILE_TABS} pestañas")
    return [_profile_tab(item) for item in value]


def _profile_view(row: Any) -> dict:
    try:
        tabs = json.loads(row["tabs_json"] or "[]")
        split_groups = json.loads(row["split_groups_json"] or "[]")
    except (TypeError, ValueError):
        tabs, split_groups = [], []
    return {
        "id": row["id"], "name": row["name"], "icon": row["icon"], "color": row["color"],
        "browserInstanceId": row["browser_instance_id"], "windowId": row["window_id"],
        "tabs": tabs if isinstance(tabs, list) else [], "activeUrl": row["active_url"],
        "splitGroups": split_groups if isinstance(split_groups, list) else [],
        "createdAt": row["creado_en"], "updatedAt": row["actualizado"],
    }


def _launcher_id(value: Any) -> str:
    ident = str(value or "").strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{1,47}", ident):
        raise _bad("id: usa 2–48 caracteres: a-z, 0-9, guion o guion bajo")
    return ident


def _launcher_dir(launcher_id: str) -> pathlib.Path:
    root = USER_LAUNCHERS_DIR.resolve(strict=False)
    target = (root / _launcher_id(launcher_id)).resolve(strict=False)
    if target.parent != root:
        raise _bad("launcher fuera de user/launchers")
    return target


def _load_manifest(launcher_id: str) -> tuple[pathlib.Path, dict]:
    folder = _launcher_dir(launcher_id)
    path = folder / "launcher.json"
    if not path.is_file():
        raise _bad(f'launcher desconocido: "{launcher_id}"', 404)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise _bad(f"launcher.json inválido: {exc}") from exc
    if data.get("schema") != "aurora.launcher/v1":
        raise _bad("launcher.json: schema debe ser aurora.launcher/v1")
    return folder, data


def _resolve_command(folder: pathlib.Path, manifest: dict) -> tuple[list[str], pathlib.Path]:
    raw = _clean_text(manifest.get("script"), "script", 160)
    relative = pathlib.Path(raw)
    if relative.is_absolute():
        raise _bad("script: debe ser relativo a su carpeta en user/launchers")
    target = (folder / relative).resolve(strict=False)
    root = folder.resolve(strict=False)
    if target != root and root not in target.parents:
        raise _bad("script: no puede salir de su carpeta de launcher")
    if target.suffix.lower() not in ALLOWED_TARGETS:
        raise _bad("script: tipo permitido .bat, .cmd, .ps1, .sh o .exe")
    if not target.is_file():
        raise _bad(f"script no encontrado: {target.name}")

    suffix = target.suffix.lower()
    if suffix in {".bat", ".cmd"}:
        if os.name != "nt":
            raise _bad("este launcher requiere Windows")
        command = [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/s", "/c", "call", str(target)]
    elif suffix == ".ps1":
        shell = shutil.which("pwsh") or shutil.which("powershell")
        if not shell:
            raise _bad("PowerShell no está disponible")
        command = [shell, "-NoLogo", "-NoProfile", "-NonInteractive", "-File", str(target)]
    elif suffix == ".sh":
        shell = shutil.which("bash")
        if not shell:
            raise _bad("bash no está disponible")
        command = [shell, str(target)]
    else:
        command = [str(target)]
    return command, target


def _rotate_log(path: pathlib.Path) -> None:
    if not path.exists() or path.stat().st_size < MAX_LOG_BYTES:
        return
    oldest = path.with_suffix(".log.3")
    oldest.unlink(missing_ok=True)
    for number in (2, 1):
        source = path.with_suffix(f".log.{number}")
        if source.exists():
            source.replace(path.with_suffix(f".log.{number + 1}"))
    path.replace(path.with_suffix(".log.1"))


def _is_running(launcher_id: str) -> bool:
    entry = _running.get(launcher_id)
    if not entry:
        return False
    process, handle = entry
    if process.poll() is None:
        return True
    try:
        handle.close()
    except Exception:
        pass
    _running.pop(launcher_id, None)
    (USER_LAUNCHER_RUNTIME_DIR / f"{launcher_id}.json").unlink(missing_ok=True)
    return False


def _launcher_view(launcher_id: str, folder: pathlib.Path, manifest: dict) -> dict:
    command: list[str] = []
    error = None
    try:
        command, target = _resolve_command(folder, manifest)
        available = True
    except HTTPException as exc:
        target = folder / str(manifest.get("script") or "")
        available = False
        error = str(exc.detail)
    return {
        "id": launcher_id,
        "name": str(manifest.get("name") or launcher_id),
        "description": str(manifest.get("description") or ""),
        "script": str(manifest.get("script") or ""),
        "url": manifest.get("url"),
        "available": available,
        "running": _is_running(launcher_id),
        "command": command,
        "target": str(target),
        "error": error,
    }


def _list_launchers() -> list[dict]:
    USER_LAUNCHERS_DIR.mkdir(parents=True, exist_ok=True)
    result = []
    for path in sorted(USER_LAUNCHERS_DIR.iterdir(), key=lambda item: item.name.lower()):
        if len(result) >= MAX_LAUNCHERS or not path.is_dir() or not (path / "launcher.json").is_file():
            continue
        try:
            folder, manifest = _load_manifest(path.name)
            result.append(_launcher_view(path.name, folder, manifest))
        except HTTPException as exc:
            result.append({"id": path.name, "name": path.name, "available": False, "running": False, "error": str(exc.detail)})
    return result


@get("/home/capabilities")
async def home_capabilities() -> dict:
    """Read-only discovery for capabilities Aurora can expose to Home."""
    return discover_home_capabilities()


@get("/home")
async def home_snapshot(request: Request) -> dict:
    uid = request.state.usuario_id
    db = await get_db()
    async with db.execute(
        "SELECT id,label,url,position,creado_en FROM home_shortcuts WHERE usuario_id=? ORDER BY position,id LIMIT 100",
        (uid,),
    ) as cur:
        shortcuts = [dict(row) for row in await cur.fetchall()]
    async with db.execute(
        "SELECT id,label,url,creado_en FROM home_favorites WHERE usuario_id=? ORDER BY creado_en DESC,id DESC LIMIT 100",
        (uid,),
    ) as cur:
        favorites = [dict(row) for row in await cur.fetchall()]
    async with db.execute(
        "SELECT id,text,due_at,done,creado_en,actualizado FROM home_reminders WHERE usuario_id=? ORDER BY done,due_at IS NULL,due_at,id DESC LIMIT 200",
        (uid,),
    ) as cur:
        reminders = [dict(row) for row in await cur.fetchall()]
    return {
        "shortcuts": shortcuts,
        "favorites": favorites,
        "reminders": reminders,
        "launchers": _list_launchers(),
        "profiles": await _list_session_profiles(db, uid),
        "paths": {"launchers": str(USER_LAUNCHERS_DIR), "logs": str(USER_LAUNCHER_LOG_DIR)},
    }


async def _list_session_profiles(db, uid: int) -> list[dict]:
    async with db.execute(
        "SELECT * FROM home_session_profiles WHERE usuario_id=? ORDER BY actualizado DESC,id DESC LIMIT ?",
        (uid, MAX_SESSION_PROFILES),
    ) as cur:
        return [_profile_view(row) for row in await cur.fetchall()]


@post("/home/profiles")
async def create_session_profile(request: Request, data: dict) -> dict:
    uid = request.state.usuario_id
    name = _clean_text(data.get("name"), "name", 80)
    tabs = _profile_tabs(data.get("tabs"))
    db = await get_db()
    async with db.execute("SELECT COUNT(*) AS n FROM home_session_profiles WHERE usuario_id=?", (uid,)) as cur:
        if (await cur.fetchone())["n"] >= MAX_SESSION_PROFILES:
            raise _bad(f"máximo {MAX_SESSION_PROFILES} perfiles")
    active_url = str(data.get("activeUrl") or "").strip() or None
    if active_url and not any(item["url"] == active_url for item in tabs):
        active_url = tabs[0]["url"] if tabs else None
    split_groups = data.get("splitGroups") if isinstance(data.get("splitGroups"), list) else []
    cursor = await db.execute(
        """INSERT INTO home_session_profiles
           (usuario_id,name,icon,color,browser_instance_id,window_id,tabs_json,active_url,split_groups_json)
           VALUES(?,?,?,?,?,?,?,?,?)""",
        (uid, name, str(data.get("icon") or "grid")[:32], str(data.get("color") or "")[:32],
         str(data.get("browserInstanceId") or "")[:160] or None,
         int(data["windowId"]) if isinstance(data.get("windowId"), int) else None,
         json.dumps(tabs, ensure_ascii=False, separators=(",", ":")), active_url,
         json.dumps(split_groups[:MAX_PROFILE_TABS], ensure_ascii=False, separators=(",", ":"))),
    )
    await db.commit()
    async with db.execute("SELECT * FROM home_session_profiles WHERE id=? AND usuario_id=?", (cursor.lastrowid, uid)) as cur:
        row = await cur.fetchone()
    return {"ok": True, "profile": _profile_view(row)}


@patch("/home/profiles/{profile_id:int}")
async def update_session_profile(request: Request, profile_id: int, data: dict) -> dict:
    fields: list[str] = []
    values: list[Any] = []
    if "name" in data: fields.append("name=?"); values.append(_clean_text(data.get("name"), "name", 80))
    if "icon" in data: fields.append("icon=?"); values.append(str(data.get("icon") or "grid")[:32])
    if "color" in data: fields.append("color=?"); values.append(str(data.get("color") or "")[:32])
    if "browserInstanceId" in data: fields.append("browser_instance_id=?"); values.append(str(data.get("browserInstanceId") or "")[:160] or None)
    if "windowId" in data: fields.append("window_id=?"); values.append(int(data["windowId"]) if isinstance(data.get("windowId"), int) else None)
    if "tabs" in data:
        tabs = _profile_tabs(data.get("tabs")); fields.append("tabs_json=?"); values.append(json.dumps(tabs, ensure_ascii=False, separators=(",", ":")))
    if "activeUrl" in data: fields.append("active_url=?"); values.append(str(data.get("activeUrl") or "").strip() or None)
    if "splitGroups" in data:
        groups = data.get("splitGroups") if isinstance(data.get("splitGroups"), list) else []
        fields.append("split_groups_json=?"); values.append(json.dumps(groups[:MAX_PROFILE_TABS], ensure_ascii=False, separators=(",", ":")))
    if not fields: raise _bad("sin cambios")
    fields.append("actualizado=unixepoch()")
    values.extend([profile_id, request.state.usuario_id])
    db = await get_db()
    cursor = await db.execute(f"UPDATE home_session_profiles SET {', '.join(fields)} WHERE id=? AND usuario_id=?", tuple(values))
    await db.commit()
    if cursor.rowcount == 0: raise _bad("perfil no encontrado", 404)
    async with db.execute("SELECT * FROM home_session_profiles WHERE id=? AND usuario_id=?", (profile_id, request.state.usuario_id)) as cur:
        row = await cur.fetchone()
    return {"ok": True, "profile": _profile_view(row)}


@delete("/home/profiles/{profile_id:int}", status_code=200)
async def delete_session_profile(request: Request, profile_id: int) -> dict:
    db = await get_db()
    cursor = await db.execute("DELETE FROM home_session_profiles WHERE id=? AND usuario_id=?", (profile_id, request.state.usuario_id))
    await db.commit()
    if cursor.rowcount == 0: raise _bad("perfil no encontrado", 404)
    return {"ok": True}


@post("/home/shortcuts")
async def create_shortcut(request: Request, data: dict) -> dict:
    uid = request.state.usuario_id
    label = _clean_text(data.get("label"), "label", 80)
    url = _http_url(data.get("url"))
    db = await get_db()
    async with db.execute("SELECT COALESCE(MAX(position),-1)+1 AS n FROM home_shortcuts WHERE usuario_id=?", (uid,)) as cur:
        position = (await cur.fetchone())["n"]
    cursor = await db.execute(
        "INSERT INTO home_shortcuts(usuario_id,label,url,position) VALUES(?,?,?,?)",
        (uid, label, url, position),
    )
    await db.commit()
    return {"ok": True, "shortcut": {"id": cursor.lastrowid, "label": label, "url": url, "position": position}}


@delete("/home/shortcuts/{item_id:int}", status_code=200)
async def delete_shortcut(request: Request, item_id: int) -> dict:
    db = await get_db()
    await db.execute("DELETE FROM home_shortcuts WHERE id=? AND usuario_id=?", (item_id, request.state.usuario_id))
    await db.commit()
    return {"ok": True}


@post("/home/favorites")
async def create_favorite(request: Request, data: dict) -> dict:
    uid = request.state.usuario_id
    label = _clean_text(data.get("label"), "label", 80)
    url = _http_url(data.get("url"))
    db = await get_db()
    await db.execute(
        "INSERT OR IGNORE INTO home_favorites(usuario_id,label,url) VALUES(?,?,?)",
        (uid, label, url),
    )
    await db.commit()
    async with db.execute(
        "SELECT id,label,url,creado_en FROM home_favorites WHERE usuario_id=? AND url=?",
        (uid, url),
    ) as cur:
        favorite = dict(await cur.fetchone())
    return {"ok": True, "favorite": favorite}


@delete("/home/favorites/{item_id:int}", status_code=200)
async def delete_favorite(request: Request, item_id: int) -> dict:
    db = await get_db()
    await db.execute("DELETE FROM home_favorites WHERE id=? AND usuario_id=?", (item_id, request.state.usuario_id))
    await db.commit()
    return {"ok": True}


@post("/home/reminders")
async def create_reminder(request: Request, data: dict) -> dict:
    text = _clean_text(data.get("text"), "text", 500)
    due_at = data.get("due_at")
    if due_at in ("", None):
        due_at = None
    elif not isinstance(due_at, int) or due_at < 0:
        raise _bad("due_at: debe ser Unix timestamp o null")
    db = await get_db()
    cursor = await db.execute(
        "INSERT INTO home_reminders(usuario_id,text,due_at) VALUES(?,?,?)",
        (request.state.usuario_id, text, due_at),
    )
    await db.commit()
    return {"ok": True, "reminder": {"id": cursor.lastrowid, "text": text, "due_at": due_at, "done": 0}}


@patch("/home/reminders/{item_id:int}")
async def update_reminder(request: Request, item_id: int, data: dict) -> dict:
    fields: list[str] = []
    values: list[Any] = []
    if "text" in data:
        fields.append("text=?")
        values.append(_clean_text(data.get("text"), "text", 500))
    if "done" in data:
        fields.append("done=?")
        values.append(1 if bool(data.get("done")) else 0)
    if "due_at" in data:
        due_at = data.get("due_at")
        if due_at is not None and (not isinstance(due_at, int) or due_at < 0):
            raise _bad("due_at: debe ser Unix timestamp o null")
        fields.append("due_at=?")
        values.append(due_at)
    if not fields:
        raise _bad("sin cambios")
    fields.append("actualizado=unixepoch()")
    values.extend([item_id, request.state.usuario_id])
    db = await get_db()
    await db.execute(f"UPDATE home_reminders SET {', '.join(fields)} WHERE id=? AND usuario_id=?", tuple(values))
    await db.commit()
    return {"ok": True}


@delete("/home/reminders/{item_id:int}", status_code=200)
async def delete_reminder(request: Request, item_id: int) -> dict:
    db = await get_db()
    await db.execute("DELETE FROM home_reminders WHERE id=? AND usuario_id=?", (item_id, request.state.usuario_id))
    await db.commit()
    return {"ok": True}


@post("/home/launchers")
async def register_launcher(data: dict) -> dict:
    if len(_list_launchers()) >= MAX_LAUNCHERS:
        raise _bad(f"máximo {MAX_LAUNCHERS} launchers")
    launcher_id = _launcher_id(data.get("id"))
    name = _clean_text(data.get("name"), "name", 80)
    script = _clean_text(data.get("script"), "script", 160)
    if pathlib.Path(script).is_absolute() or pathlib.Path(script).suffix.lower() not in ALLOWED_TARGETS:
        raise _bad("script: nombre relativo .bat, .cmd, .ps1, .sh o .exe")
    folder = _launcher_dir(launcher_id)
    manifest_path = folder / "launcher.json"
    if manifest_path.exists():
        raise _bad(f'launcher ya existe: "{launcher_id}"', 409)
    folder.mkdir(parents=True, exist_ok=True)
    manifest = {
        "schema": "aurora.launcher/v1",
        "id": launcher_id,
        "name": name,
        "description": str(data.get("description") or "")[:240],
        "script": script,
        "url": _http_url(data.get("url"), optional=True),
    }
    temporary = manifest_path.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    temporary.replace(manifest_path)
    return {"ok": True, "launcher": _launcher_view(launcher_id, folder, manifest), "folder": str(folder)}


@post("/home/launchers/{launcher_id:str}/start")
async def start_launcher(launcher_id: str, data: dict) -> dict:
    launcher_id = _launcher_id(launcher_id)
    if data.get("confirmation") != launcher_id:
        raise _bad(f'confirmation: escribe exactamente "{launcher_id}"')
    if _is_running(launcher_id):
        folder, manifest = _load_manifest(launcher_id)
        return {"ok": True, "already_running": True, "launcher": _launcher_view(launcher_id, folder, manifest)}
    folder, manifest = _load_manifest(launcher_id)
    command, _ = _resolve_command(folder, manifest)
    USER_LAUNCHER_LOG_DIR.mkdir(parents=True, exist_ok=True)
    USER_LAUNCHER_RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    log_path = USER_LAUNCHER_LOG_DIR / f"{launcher_id}.log"
    _rotate_log(log_path)
    handle = log_path.open("a", encoding="utf-8", buffering=1)
    handle.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] START {json.dumps(command, ensure_ascii=False)}\n")
    kwargs: dict[str, Any] = {"cwd": str(folder), "stdout": handle, "stderr": subprocess.STDOUT, "stdin": subprocess.DEVNULL, "shell": False}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
    else:
        kwargs["start_new_session"] = True
    try:
        process = subprocess.Popen(command, **kwargs)
    except Exception:
        handle.close()
        raise
    _running[launcher_id] = (process, handle)
    runtime = {"id": launcher_id, "pid": process.pid, "started_at": int(time.time()), "command": command}
    (USER_LAUNCHER_RUNTIME_DIR / f"{launcher_id}.json").write_text(json.dumps(runtime, indent=2), encoding="utf-8")
    return {"ok": True, "pid": process.pid, "command": command, "url": manifest.get("url")}


@post("/home/launchers/{launcher_id:str}/stop")
async def stop_launcher(launcher_id: str, data: dict) -> dict:
    launcher_id = _launcher_id(launcher_id)
    if data.get("confirmation") != launcher_id:
        raise _bad(f'confirmation: escribe exactamente "{launcher_id}"')
    entry = _running.get(launcher_id)
    if not entry or not _is_running(launcher_id):
        return {"ok": True, "running": False}
    process, handle = entry
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=3)
    handle.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] STOP exit={process.returncode}\n")
    handle.close()
    _running.pop(launcher_id, None)
    (USER_LAUNCHER_RUNTIME_DIR / f"{launcher_id}.json").unlink(missing_ok=True)
    return {"ok": True, "running": False, "exit_code": process.returncode}


@get("/home/launchers/{launcher_id:str}/logs")
async def launcher_logs(launcher_id: str) -> dict:
    launcher_id = _launcher_id(launcher_id)
    path = USER_LAUNCHER_LOG_DIR / f"{launcher_id}.log"
    if not path.exists():
        return {"id": launcher_id, "text": "", "path": str(path)}
    with path.open("rb") as handle:
        handle.seek(max(0, path.stat().st_size - 64 * 1024))
        text = handle.read().decode("utf-8", errors="replace")
    return {"id": launcher_id, "text": text, "path": str(path), "truncated": path.stat().st_size > 64 * 1024}


HOME_ROUTES = [
    home_capabilities,
    home_snapshot,
    create_session_profile,
    update_session_profile,
    delete_session_profile,
    create_shortcut,
    delete_shortcut,
    create_favorite,
    delete_favorite,
    create_reminder,
    update_reminder,
    delete_reminder,
    register_launcher,
    start_launcher,
    stop_launcher,
    launcher_logs,
]

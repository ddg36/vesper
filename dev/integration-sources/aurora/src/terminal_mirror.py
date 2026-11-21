import json
import logging
import re
import shlex
import shutil
import subprocess
import time

from litestar import post

from user_paths import USER_LOG_DIR

log = logging.getLogger("aurora.terminal_mirror")

# Aurora UI/UX for the mirror terminal is Vesper-exclusive. Aurora only ships relay/backend plumbing.
LOG_DIR = USER_LOG_DIR / "terminal-mirror"
MAX_LOG_BYTES = 5_000_000
SLOW_SECONDS = 30
GENERAL = "general"
_GREEN, _RED, _YELLOW, _RESET = "\x1b[1;32m", "\x1b[1;31m", "\x1b[1;33m", "\x1b[0m"
_EXIT_RE = re.compile(r"Command exited with code (\d+)")

_TERMINALS = (
    ("x-terminal-emulator", ["-e"]),
    ("gnome-terminal", ["--"]),
    ("konsole", ["-e"]),
    ("kitty", []),
    ("xterm", ["-e"]),
)


def session_of(owner: dict | None) -> str:
    owner = owner or {}
    tab = owner.get("tabId")
    if tab is None:
        return GENERAL
    return f"{tab}-{owner.get('frameId') or 0}"


def source_of(owner: dict | None) -> str:
    owner = owner or {}
    return str(owner.get("driver") or owner.get("sitio") or "")


def log_path(session: str = GENERAL):
    safe = re.sub(r"[^\w.-]+", "_", str(session or GENERAL)) or GENERAL
    return LOG_DIR / f"{safe}.log"


def _append(session: str, text: str) -> None:
    path = log_path(session)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists() and path.stat().st_size > MAX_LOG_BYTES:
            path.write_text("", encoding="utf-8")
        with path.open("a", encoding="utf-8") as handle:
            handle.write(text)
    except OSError as exc:
        log.debug("terminal mirror write failed: %s", exc)


def _prompt(source: str) -> str:
    tag = f"deml-sys[{source}]$" if source else "deml-sys$"
    return f"{_GREEN}{tag}{_RESET}"


def _footer(state: str, ok: bool, seconds: float) -> str:
    color = _RED if not ok else (_YELLOW if seconds > SLOW_SECONDS else _GREEN)
    return f"{color}[{state} · {seconds:.2f} s]{_RESET}\n\n"


def _text_of(result: dict | None) -> str:
    result = result or {}
    parts = [
        part.get("text", "")
        for part in (result.get("content") or [])
        if isinstance(part, dict)
    ]
    return "".join(parts) or str(result.get("output") or "")


class BashMirror:
    def __init__(self, command: str, owner: dict | None = None):
        self.started = time.perf_counter()
        self.streamed = ""
        self.session = session_of(owner)
        _append(self.session, f"{_prompt(source_of(owner))} {command}\n")

    def update(self, partial: dict | None) -> None:
        text = _text_of(partial)
        # ponytail: Pi streams a rolling tail; updates that drop the prefix are skipped, add overlap matching if needed
        if text.startswith(self.streamed) and len(text) > len(self.streamed):
            _append(self.session, text[len(self.streamed):])
            self.streamed = text

    def wrap(self, inner):
        def callback(partial):
            self.update(partial)
            return inner(partial) if inner else None
        return callback

    def finish(self, result: dict | None, cancelled: bool = False) -> None:
        final = _text_of(result)
        if not self.streamed:
            _append(self.session, final if final.endswith("\n") or not final else final + "\n")
        elif final.startswith(self.streamed) and len(final) > len(self.streamed):
            _append(self.session, final[len(self.streamed):])
        result = result or {}
        code = result.get("exit_code")
        if code is None:
            code = (result.get("details") or {}).get("exit_code")
        if code is None and (match := _EXIT_RE.search(final)):
            code = int(match.group(1))
        failed = cancelled or (bool(result.get("is_error")) if code is None else code != 0)
        state = "cancelled" if cancelled else (
            f"exit {code}" if code is not None else ("error" if failed else "done"))
        _append(self.session, _footer(state, not failed, time.perf_counter() - self.started))


def mirror_tool(tool: str, args: dict | None, owner: dict | None = None):
    started = time.perf_counter()
    session = session_of(owner)
    summary = json.dumps(args or {}, ensure_ascii=False, default=str)
    _append(session, f"{_prompt(source_of(owner))} {tool} {summary[:300]}\n")

    def done(ok: bool) -> None:
        _append(session, _footer("ok" if ok else "error", ok, time.perf_counter() - started))

    return done


def mirror_note(owner: dict | None, text: str, level: str = "warn") -> None:
    color = {"warn": _YELLOW, "ok": _GREEN, "error": _RED}.get(level, _YELLOW)
    _append(session_of(owner), f"{color}{text}{_RESET}\n")


def _already_open(path) -> bool:
    return subprocess.run(
        ["pgrep", "-f", f"tail -n 200 -F {path}"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    ).returncode == 0


def open_terminal(session: str = GENERAL, label: str = "") -> dict:
    path = log_path(session)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.touch()
    if _already_open(path):
        return {"ok": True, "already_open": True, "session": session, "log": str(path)}
    title = f"deml-sys · {label or session}"
    script = (
        f"printf '\\033]0;%s\\007' {shlex.quote(title)}; "
        f"exec tail -n 200 -F {shlex.quote(str(path))}"
    )
    for name, flags in _TERMINALS:
        exe = shutil.which(name)
        if not exe:
            continue
        try:
            subprocess.Popen(
                [exe, *flags, "sh", "-c", script], start_new_session=True,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
        except OSError as exc:
            log.warning("terminal mirror: %s failed: %s", name, exc)
            continue
        return {"ok": True, "terminal": name, "session": session, "log": str(path)}
    return {"ok": False, "error": "No terminal emulator found", "log": str(path)}


@post("/terminal-mirror/open")
async def terminal_mirror_open(data: dict) -> dict:
    return open_terminal(str(data.get("session") or GENERAL), str(data.get("label") or ""))


TERMINAL_MIRROR_ROUTES = [terminal_mirror_open]

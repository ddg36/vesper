import json
import logging
import logging.handlers
import time

from user_paths import USER_LOG_DIR, load_toml

LOG_DIR = USER_LOG_DIR
LOG_DIR.mkdir(parents=True, exist_ok=True)


def _retention_int(name: str, default: int, minimum: int) -> int:
    value = load_toml("server.toml").get("retention", {}).get(name, default)
    try:
        return max(minimum, int(value))
    except (TypeError, ValueError):
        return default


def prune_log_files() -> int:
    max_files = _retention_int("log_files", 20, 4)
    max_days = _retention_int("log_days", 30, 1)
    cutoff = time.time() - max_days * 86400
    deleted = 0

    files = [path for path in LOG_DIR.glob("*.log*") if path.is_file()]
    for path in files:
        if path.name == "aurora.log":
            continue
        try:
            if path.stat().st_mtime < cutoff:
                path.unlink()
                deleted += 1
        except OSError:
            pass

    files = sorted(
        (path for path in LOG_DIR.glob("*.log*") if path.is_file()),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    keep = set(files[:max_files])
    keep.add(LOG_DIR / "aurora.log")
    for path in files:
        if path in keep:
            continue
        try:
            path.unlink()
            deleted += 1
        except OSError:
            pass
    return deleted


class JSONFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        obj = {
            "ts": round(record.created, 3),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        if record.exc_info:
            obj["exc"] = self.formatException(record.exc_info)
        return json.dumps(obj, ensure_ascii=False)


def setup_logging(level: int = logging.INFO) -> logging.Logger:
    pruned = prune_log_files()
    root = logging.getLogger()
    root.setLevel(level)
    root.handlers.clear()

    console = logging.StreamHandler()
    console.setLevel(level)
    console.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s", datefmt="%H:%M:%S"))
    root.addHandler(console)

    file_handler = logging.handlers.RotatingFileHandler(
        LOG_DIR / "aurora.log",
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
    )
    file_handler.setLevel(level)
    file_handler.setFormatter(JSONFormatter())
    root.addHandler(file_handler)

    if pruned:
        root.info("retención de logs: %d archivos antiguos eliminados", pruned)

    return logging.getLogger("aurora")

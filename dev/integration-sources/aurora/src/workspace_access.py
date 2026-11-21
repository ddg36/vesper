import pathlib

from user_paths import configured_workspace

WORKSPACE = configured_workspace()
SKIP_DIRS = {'node_modules', '.git', '__pycache__', '.venv', 'venv', 'cloud'}


def is_inside(path, root) -> bool:
    try:
        resolved = pathlib.Path(path).resolve()
        base = pathlib.Path(root).resolve()
        return resolved == base or base in resolved.parents
    except Exception:
        return False


def safe(path_str: str) -> pathlib.Path:
    raw = str(path_str or '.').replace('\\', '/')
    candidate = pathlib.Path(raw)
    target = candidate.resolve() if candidate.is_absolute() else (WORKSPACE / raw.lstrip('/')).resolve()
    if not is_inside(target, WORKSPACE):
        raise PermissionError(f'Path fuera del workspace permitido: {path_str}')
    return target


def rel(path) -> str:
    try:
        return pathlib.Path(path).resolve().relative_to(WORKSPACE).as_posix()
    except Exception:
        return str(path)

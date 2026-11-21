from user_paths import AURORA_STATE_ROOT, USER_ROOT

# Documentos controlados por el usuario. El estado
# interno vive en AURORA_STATE_ROOT y jamás forma parte de este montaje.
BASE = USER_ROOT
STATE_ROOT = AURORA_STATE_ROOT

# Directorios heredados que pudieron quedar dentro de user/ antes de separar
# el volumen privado. No se muestran ni se pueden alcanzar con rutas directas.
PROTECTED_TOP_LEVEL = {
    'databases', 'config', 'logs', 'cache', 'tmp', 'artifacts', 'backups',
    'pi', 'nexus', 'runtime', 'launchers', 'aurora-terminal',
}

SKIP_DIRS = {'node_modules', '.git', '__pycache__', '.venv', 'venv'}
MAX_OUTPUT_CHARS = 200_000


def is_protected(path) -> bool:
    try:
        relative = path.resolve().relative_to(BASE.resolve())
    except (ValueError, OSError):
        return False
    return bool(relative.parts and relative.parts[0] in PROTECTED_TOP_LEVEL)


def clip(text: str) -> tuple[str, bool]:
    text = text or ''
    if len(text) <= MAX_OUTPUT_CHARS:
        return text, False
    return text[:MAX_OUTPUT_CHARS], True

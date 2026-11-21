

import platform

from runtime_discovery import find_node
from user_paths import PROJECT_ROOT, load_toml

_cfg = load_toml('llm.toml')

PI = _cfg.get('pi', {})

_WIN = platform.system() == 'Windows'
_SUFIJO = '_windows' if _WIN else '_linux'


def por_so(clave: str, default: str) -> str:
    return PI.get(clave + _SUFIJO) or PI.get(clave) or default


RUNTIME = por_so('runtime', '') or find_node() or ''

CWD = PI.get('cwd', str(PROJECT_ROOT))

__all__ = ['PI', 'por_so', 'RUNTIME', 'CWD']

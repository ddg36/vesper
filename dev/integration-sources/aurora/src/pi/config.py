
import json
import pathlib
import re

from pi_config import PI as _pi, por_so as _por_so
from pi_config import CWD, RUNTIME
from runtime_discovery import find_pi
from user_paths import USER_PI_DIR

VERSION = '1.0.0'

PI_BIN = _por_so('bin', '') or find_pi() or ''

_session_dir_cfg = _pi.get('session_dir')
SESSION_DIR = None
if _session_dir_cfg:
    _session_dir = pathlib.Path(_session_dir_cfg)
    SESSION_DIR = str(_session_dir if _session_dir.is_absolute() else USER_PI_DIR / _session_dir)

AURORA_DATA_DIR = str(USER_PI_DIR)

EXTRA_ARGS = list(_pi.get('extra_args', []))


def _pi_package_dir() -> pathlib.Path | None:
    try:
        resolved = pathlib.Path(PI_BIN).expanduser().resolve()
        # The managed Pi installer starts through bin/pi-launcher.js; the
        # executable is not located inside the actual npm package.
        managed = resolved.parent.parent / 'install'
        selected = managed / 'current-version'
        if resolved.parent.name.lower() == 'bin' and selected.is_file():
            version = selected.read_text(encoding='utf-8').strip()
            if re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][\w.-]+)?', version):
                package_dir = managed / 'releases' / version / 'node_modules' / '@earendil-works' / 'pi-coding-agent'
                package_json = package_dir / 'package.json'
                if package_json.is_file():
                    metadata = json.loads(package_json.read_text(encoding='utf-8'))
                    if (metadata.get('name') == '@earendil-works/pi-coding-agent'
                            and metadata.get('version') == version):
                        return package_dir
        for parent in (resolved.parent, *resolved.parents):
            package_json = parent / 'package.json'
            if not package_json.is_file():
                continue
            try:
                meta = json.loads(package_json.read_text(encoding='utf-8'))
            except (OSError, ValueError):
                continue
            if meta.get('name') == '@earendil-works/pi-coding-agent':
                return parent
    except (OSError, ValueError):
        pass
    return None


def _pi_version() -> str:
    package_dir = _pi_package_dir()
    if not package_dir:
        return ''
    try:
        return str(json.loads((package_dir / 'package.json').read_text(encoding='utf-8')).get('version') or '')
    except (OSError, ValueError):
        return ''


PI_PACKAGE_DIR = _pi_package_dir()
PI_VERSION = _pi_version()

TIMEOUT_CMD = float(_pi.get('timeout_cmd', 30))

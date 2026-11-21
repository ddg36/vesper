import os
import platform

from user_paths import load_toml

IS_WIN = platform.system() == 'Windows'
MAX_OUTPUT_CHARS = 20_000
MAX_SHELL_COMMAND_CHARS = 20_000
MAX_SHELL_CWD_CHARS = 32_768

DESTRUCTIVE = {'rm', 'dd', 'mkfs', 'shred', 'wipefs', 'fdisk', 'rmdir', 'del', 'rd', 'diskpart', 'cipher', 'sfc'}
BLOCK_PATTERNS = (
    'rm -rf', 'rm -fr', 'chmod -R', 'chown -R', ':(){',
    'curl | bash', 'wget | bash',
    'del /s', 'rmdir /s', 'rd /s', 'format c:', 'format d:', 'cipher /w',
)


def _read_shell_read_only() -> bool:
    if (env := os.environ.get('AURORA_SHELL_READONLY')) is not None:
        return env.strip().lower() in ('1', 'true', 'si', 'sí', 'yes')
    try:
        runtime = load_toml('server.toml').get('runtime', {})
        shell = runtime.get('shell', {}) if isinstance(runtime, dict) else {}
        return bool(shell.get('read_only', False)) if isinstance(shell, dict) else False
    except Exception:
        return False


SHELL_READ_ONLY = _read_shell_read_only()


def shell_read_only_block() -> dict | None:
    if SHELL_READ_ONLY:
        return {
            'ok': False,
            'blocked': True,
            'error': 'Shell de Aurora en modo solo lectura ([runtime.shell].read_only o AURORA_SHELL_READONLY)',
        }
    return None


def clip(text: str) -> tuple[str, bool]:
    value = text or ''
    if len(value) <= MAX_OUTPUT_CHARS:
        return value, False
    return value[:MAX_OUTPUT_CHARS], True

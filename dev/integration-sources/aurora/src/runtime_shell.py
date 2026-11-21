import pathlib
import shlex

from litestar import post
from litestar.connection import Request

from runtime_audit import registrar_usuario
from runtime_config import BLOCK_PATTERNS, DESTRUCTIVE, IS_WIN, MAX_SHELL_COMMAND_CHARS, MAX_SHELL_CWD_CHARS, shell_read_only_block, clip
from runtime_tasks import create_job, normalize_origin, normalize_timeout
from workspace_access import safe


_SHELL_PREFIX_WORDS = {'if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', 'time'}
_SHELL_WRAPPERS = {'sudo', 'env', 'command', 'nohup', 'exec', 'builtin'}
_SHELL_INTERPRETERS = {'sh', 'bash', 'dash', 'zsh', 'ksh', 'cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe'}
_ASSIGNMENT_CHARS = set('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_')


def _shell_segments(cmd: str) -> list[str]:
    """Divide operadores shell básicos sin partir texto entre comillas.

    No intenta interpretar Bash completo: sólo identifica límites donde puede
    comenzar otro comando. También trata paréntesis/backticks como límites para
    cubrir sustituciones y subshells conservadoramente.
    """
    segments: list[str] = []
    buf: list[str] = []
    quote: str | None = None
    escaped = False

    def flush() -> None:
        text = ''.join(buf).strip()
        if text:
            segments.append(text)
        buf.clear()

    for ch in cmd:
        if escaped:
            buf.append(ch)
            escaped = False
            continue
        if ch == '\\' and quote != "'":
            buf.append(ch)
            escaped = True
            continue
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = None
            continue
        if ch in ("'", '"'):
            quote = ch
            buf.append(ch)
            continue
        if ch in (';', '\n', '|', '&', '(', ')', '`'):
            flush()
            continue
        buf.append(ch)
    flush()
    return segments


def _looks_assignment(token: str) -> bool:
    if '=' not in token:
        return False
    name = token.split('=', 1)[0]
    return bool(name) and (name[0].isalpha() or name[0] == '_') and all(ch in _ASSIGNMENT_CHARS for ch in name)


def _segment_tokens(segment: str) -> list[str]:
    try:
        return shlex.split(segment, posix=not IS_WIN)
    except ValueError:
        # Entrada incompleta/mal citada: clasificación conservadora sin hacer
        # fallar la ruta. La shell real seguirá siendo quien reporte sintaxis.
        return segment.split()


def _skip_options(tokens: list[str], index: int, *, value_options: set[str] | None = None) -> int:
    value_options = value_options or set()
    while index < len(tokens) and tokens[index].startswith('-') and tokens[index] != '-':
        option = tokens[index].lower()
        index += 1
        if option in value_options and index < len(tokens):
            index += 1
    return index


def _segment_executable(tokens: list[str]) -> tuple[str, int]:
    index = 0
    while index < len(tokens):
        token = tokens[index]
        base = pathlib.Path(token).name.lower()
        if base in _SHELL_PREFIX_WORDS or _looks_assignment(token):
            index += 1
            continue
        if base not in _SHELL_WRAPPERS:
            return base, index
        index += 1
        if base == 'sudo':
            index = _skip_options(tokens, index, value_options={'-u', '--user', '-g', '--group', '-h', '--host', '-p', '--prompt', '-c', '--close-from', '-t', '--type', '-r', '--role'})
        elif base == 'env':
            index = _skip_options(tokens, index, value_options={'-u', '--unset', '-c', '--chdir'})
            while index < len(tokens) and _looks_assignment(tokens[index]):
                index += 1
        else:
            index = _skip_options(tokens, index)
    return '', index


def _strip_outer_quotes(value: str) -> str:
    text = str(value or '').strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in ("'", '"'):
        return text[1:-1]
    return text


def _nested_shell_payload(tokens: list[str], executable_index: int, executable: str) -> str | None:
    if executable not in _SHELL_INTERPRETERS:
        return None
    args = tokens[executable_index + 1:]
    for i, token in enumerate(args):
        lowered = token.lower()
        if lowered in {'-c', '/c', '-command', '-encodedcommand'} and i + 1 < len(args):
            # EncodedCommand no es legible de forma fiable: el mero wrapper ya
            # se considera sensible y requiere aprobación.
            if lowered == '-encodedcommand':
                return '__opaque_nested_shell__'
            return _strip_outer_quotes(args[i + 1])
    return None


def destructive_shell_command(cmd: str, *, _depth: int = 0) -> str | None:
    """Devuelve el ejecutable destructivo que obliga a pedir aprobación."""
    if _depth > 3:
        return 'nested-shell'
    for segment in _shell_segments(cmd):
        tokens = _segment_tokens(segment)
        if not tokens:
            continue
        executable, index = _segment_executable(tokens)
        if not executable:
            continue
        if executable in DESTRUCTIVE:
            return executable
        nested = _nested_shell_payload(tokens, index, executable)
        if nested == '__opaque_nested_shell__':
            return executable
        if nested:
            found = destructive_shell_command(nested, _depth=_depth + 1)
            if found:
                return found
    return None


async def ejecutar_shell_async(cmd: str, cwd: str = '.', origin: dict | None = None, timeout: float | None = None, approved: bool = False, *, audit_user_id=None, audit_source: str = 'runtime', approval_id: str | None = None, origin_truncated: bool = False) -> dict:
    # Política global aplicada también a tools y approvals ya concedidas.
    if bloqueo := shell_read_only_block():
        return bloqueo
    # Todas las entradas (endpoint, tool y approvals ya concedidas) pasan por
    # las mismas políticas. `approved` sólo evita un segundo prompt.
    cmd = (cmd or '').strip()
    if not cmd:
        return {'ok': False, 'error': 'Falta cmd'}
    if len(cmd) > MAX_SHELL_COMMAND_CHARS:
        return {
            'ok': False,
            'blocked': True,
            'error': f'Comando demasiado largo; máximo {MAX_SHELL_COMMAND_CHARS} caracteres',
        }
    cwd = str(cwd or '.')
    if len(cwd) > MAX_SHELL_CWD_CHARS:
        return {
            'ok': False,
            'blocked': True,
            'error': f'cwd demasiado largo; máximo {MAX_SHELL_CWD_CHARS} caracteres',
        }
    lowered = cmd.lower()
    if any(pat.lower() in lowered for pat in BLOCK_PATTERNS):
        return {'ok': False, 'blocked': True, 'error': 'Comando peligroso bloqueado'}
    try:
        cwd_path = safe(cwd)
    except (PermissionError, ValueError) as e:
        return {'ok': False, 'blocked': True, 'error': str(e)}

    destructive = destructive_shell_command(cmd)
    if not approved and destructive:
        from runtime_approvals import crear_aprobacion
        approval_origin, approval_origin_truncated = normalize_origin(origin)
        approval_command = {
            'cmd': cmd,
            'cwd': cwd,
            'timeout': normalize_timeout(timeout),
            'origin': approval_origin,
            'origin_truncated': bool(origin_truncated) or approval_origin_truncated,
        }
        approval = crear_aprobacion(
            'runtime/shell/run',
            approval_command,
            f'Comando destructivo requiere aprobación: {destructive}',
            usuario_id=audit_user_id,
            audit_source=audit_source,
        )
        if approval.get('approval_required'):
            from runtime_approvals import _emit_pending_state
            await _emit_pending_state(audit_user_id)
        return approval

    job = create_job(
        cmd, str(cwd_path), origin, normalize_timeout(timeout),
        usuario_id=audit_user_id, origin_truncated=origin_truncated,
    )
    if job is None:
        return {'ok': False, 'busy': True, 'error': 'Runtime shell ocupado; demasiadas tareas activas'}
    r = await job.run()
    out = {
        'ok': r['exit_code'] == 0 if r['exit_code'] is not None else False,
        'code': r['exit_code'],
        'stdout': r['stdout'],
        'stderr': r['stderr'],
        'job_id': r['id'],
        'killed': r['status'] == 'killed',
        'timed_out': r['status'] == 'timed_out',
        'timeout': r.get('timeout'),
        'truncated': r.get('truncated', False),
    }
    if out['timed_out']:
        out['error'] = f"Timeout tras {out.get('timeout', 600):g}s"
    elif out['killed']:
        out['error'] = 'Interrupted'

    await registrar_usuario(audit_user_id, 'shell/run', {
        'cmd': cmd[:500],
        'cwd': str(cwd)[:500],
        'job_id': r.get('id'),
        'status': r.get('status'),
        'code': r.get('exit_code'),
        'timeout': r.get('timeout'),
        'timed_out': out['timed_out'],
        'killed': out['killed'],
        'truncated': out['truncated'],
        'approved': bool(approved),
        'source': str(audit_source or 'runtime')[:80],
        'approval_id': approval_id,
    })
    return out


@post('/runtime/shell/run')
async def shell_run(request: Request, data: dict) -> dict:
    return await ejecutar_shell_async(
        str(data.get('cmd') or ''),
        str(data.get('cwd') or '.'),
        data.get('origin'),
        data.get('timeout'),
        audit_user_id=getattr(request.state, 'usuario_id', None),
        audit_source='runtime-api',
    )


SHELL_RUNTIME_ROUTES = [shell_run]

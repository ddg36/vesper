from __future__ import annotations

import asyncio
import os
import pathlib
import platform
import shutil
import signal
import tempfile
import time
import uuid

from litestar import post

from runtime_discovery import find_node
from user_paths import USER_TEMP_DIR

IS_WIN = platform.system() == 'Windows'
MAX_OUTPUT_CHARS = 20_000
MAX_OUTPUT_BYTES = 64_000
MAX_SOURCE_BYTES = 256 * 1024
MAX_ACTIVE_RUNS = 4
MAX_FILE_BYTES = 8 * 1024 * 1024
MAX_OPEN_FILES = 256
MAX_PROCESSES = 64
DEFAULT_TIMEOUT = 60
RUNNER_DIR = USER_TEMP_DIR / 'code-runner'

MEMORY_LIMIT_BYTES = {
    'py': 512 * 1024 * 1024,
    'python': 512 * 1024 * 1024,
    'js': 2048 * 1024 * 1024,
    'javascript': 2048 * 1024 * 1024,
    'node': 2048 * 1024 * 1024,
    'sh': 256 * 1024 * 1024,
    'bash': 256 * 1024 * 1024,
}

LANGS = {
    'py': {'suffix': '.py'},
    'python': {'suffix': '.py'},
    'js': {'suffix': '.js'},
    'javascript': {'suffix': '.js'},
    'node': {'suffix': '.js'},
    'sh': {'suffix': '.ps1' if IS_WIN else '.sh'},
    'bash': {'suffix': '.ps1' if IS_WIN else '.sh'},
}


def _clip(text: str) -> tuple[str, bool]:
    value = text or ''
    if len(value) <= MAX_OUTPUT_CHARS:
        return value, False
    return value[:MAX_OUTPUT_CHARS], True


def _normalize_timeout(value) -> int:
    try:
        parsed = int(value or DEFAULT_TIMEOUT)
    except (TypeError, ValueError, OverflowError):
        parsed = DEFAULT_TIMEOUT
    return max(1, min(parsed, 300))


async def _read_bounded_stream(stream: asyncio.StreamReader | None) -> tuple[bytes, bool]:
    if stream is None:
        return b'', False
    chunks: list[bytes] = []
    kept = 0
    truncated = False
    while True:
        chunk = await stream.read(4096)
        if not chunk:
            break
        remaining = MAX_OUTPUT_BYTES - kept
        if remaining > 0:
            piece = chunk[:remaining]
            chunks.append(piece)
            kept += len(piece)
        if len(chunk) > max(remaining, 0) or kept >= MAX_OUTPUT_BYTES:
            truncated = True
    return b''.join(chunks), truncated


def _decode_bounded_output(raw: bytes, overflow: bool) -> tuple[str, bool]:
    text, clipped = _clip(raw.decode('utf-8', errors='replace'))
    return text, bool(overflow or clipped)


def _sandboxed_command(lang: str, source: pathlib.Path, workspace: pathlib.Path, timeout: int) -> tuple[list[str], dict] | tuple[None, None]:
    """Ejecuta snippets de Aurora en Bubblewrap sin red ni acceso al workspace.

    El runner usa .aurora-state/tmp/code-runner como almacenamiento efímero.
    No depende de Nexus ni monta archivos del usuario dentro del sandbox.
    """
    bwrap = shutil.which('bwrap')
    if not bwrap:
        return None, None

    cmd = [
        bwrap, '--die-with-parent', '--new-session',
        '--unshare-user', '--uid', '0', '--gid', '0',
        '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-net',
    ]
    for system_dir in ('/usr', '/lib', '/lib64', '/bin'):
        if pathlib.Path(system_dir).exists():
            cmd += ['--ro-bind', system_dir, system_dir]

    sandbox_source = f'/workspace/{source.name}'
    cmd += [
        '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
        '--bind', str(workspace), '/workspace', '--chdir', '/workspace',
    ]

    if lang in ('py', 'python'):
        runtime_cmd = ['/usr/bin/python3', '-I', sandbox_source]
    elif lang in ('js', 'javascript', 'node'):
        node = find_node()
        if not node:
            return None, None
        # Node suele venir de nvm y vivir bajo $HOME, una ruta que no se
        # expone al sandbox. Montamos únicamente el ejecutable, de solo
        # lectura, en una ubicación estable dentro de Bubblewrap.
        cmd += ['--dir', '/runtime', '--ro-bind', str(node), '/runtime/node']
        runtime_cmd = ['/runtime/node', '--max-old-space-size=512', sandbox_source]
    else:
        runtime_cmd = ['/bin/bash', '--noprofile', '--norc', sandbox_source]

    # Los límites se aplican DESPUÉS de entrar a los namespaces de Bubblewrap.
    # RLIMIT_NPROC es seguro aquí porque el proceso ya vive en un user namespace
    # propio: no cuenta los procesos del UID de la sesión host.
    cpu_seconds = max(2, min(int(timeout), 300) + 2)
    cmd += [
        '/usr/bin/prlimit',
        f'--as={MEMORY_LIMIT_BYTES[lang]}',
        f'--fsize={MAX_FILE_BYTES}',
        f'--nofile={MAX_OPEN_FILES}',
        f'--nproc={MAX_PROCESSES}',
        '--core=0',
        f'--cpu={cpu_seconds}',
        '--',
        *runtime_cmd,
    ]

    env = {
        'PATH': '/usr/bin:/bin',
        'LANG': 'C.UTF-8',
        'HOME': '/tmp',
        'AURORA_CODE_RUNNER': '1',
    }
    return cmd, env


ACTIVE_RUNS: dict[str, dict] = {}


async def _terminate_process(proc: asyncio.subprocess.Process) -> None:
    if proc.returncode is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    try:
        await asyncio.wait_for(proc.wait(), timeout=1.0)
        return
    except asyncio.TimeoutError:
        pass
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        return
    await proc.wait()


async def execute_code(data: dict) -> dict:
    lang = str(data.get('lang') or 'py').lower()
    code = str(data.get('code') or '')
    timeout = _normalize_timeout(data.get('timeout'))
    requested_run_id = str(data.get('run_id') or '').strip()
    run_id = requested_run_id[:128] or uuid.uuid4().hex

    if lang not in LANGS:
        return {'ok': False, 'error': f'Lenguaje no soportado: {lang}. Usa: py, js, sh', 'run_id': run_id}
    if not code.strip():
        return {'ok': False, 'error': 'Falta code', 'run_id': run_id}
    source_bytes = len(code.encode('utf-8'))
    if source_bytes > MAX_SOURCE_BYTES:
        return {'ok': False, 'error': f'Código demasiado grande: máximo {MAX_SOURCE_BYTES} bytes', 'run_id': run_id}
    if IS_WIN:
        return {'ok': False, 'error': 'Runner seguro no disponible en Windows (requiere sandbox aislado)', 'run_id': run_id}
    if run_id in ACTIVE_RUNS:
        return {'ok': False, 'error': 'run_id ya está en uso', 'run_id': run_id}
    if len(ACTIVE_RUNS) >= MAX_ACTIVE_RUNS:
        return {'ok': False, 'busy': True, 'error': 'Runner ocupado: demasiadas ejecuciones activas', 'run_id': run_id}

    RUNNER_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='run-', dir=str(RUNNER_DIR)) as temp_dir:
        workspace = pathlib.Path(temp_dir)
        source = workspace / f'cell{LANGS[lang]["suffix"]}'
        source.write_text(code, encoding='utf-8')

        args, env = _sandboxed_command(lang, source, workspace, timeout)
        if not args:
            return {'ok': False, 'error': f'Runtime seguro no disponible para {lang} (requiere Bubblewrap)', 'run_id': run_id}

        # Reservar justo antes del primer await mantiene la admisión atómica
        # dentro del event loop sin dejar slots fantasma si el runtime seguro
        # no pudo construirse.
        entry = {'proc': None, 'cancelled': False}
        ACTIVE_RUNS[run_id] = entry
        started = time.monotonic()
        try:
            proc = await asyncio.create_subprocess_exec(
                *args,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=env,
                start_new_session=True,
            )
        except Exception:
            ACTIVE_RUNS.pop(run_id, None)
            raise
        entry['proc'] = proc
        if entry['cancelled']:
            await _terminate_process(proc)
            ACTIVE_RUNS.pop(run_id, None)
            return {
                'ok': False,
                'cancelled': True,
                'error': 'Cancelado',
                'run_id': run_id,
                'duracion_ms': int((time.monotonic() - started) * 1000),
            }
        stdout_task = asyncio.create_task(_read_bounded_stream(proc.stdout))
        stderr_task = asyncio.create_task(_read_bounded_stream(proc.stderr))
        try:
            try:
                await asyncio.wait_for(proc.wait(), timeout=timeout)
            except asyncio.TimeoutError:
                await _terminate_process(proc)
                (stdout_raw, stdout_overflow), (stderr_raw, stderr_overflow) = await asyncio.gather(stdout_task, stderr_task)
                stdout, stdout_truncated = _decode_bounded_output(stdout_raw, stdout_overflow)
                stderr, stderr_truncated = _decode_bounded_output(stderr_raw, stderr_overflow)
                return {
                    'ok': False,
                    'error': f'Timeout tras {timeout}s',
                    'timed_out': True,
                    'stdout': stdout,
                    'stderr': stderr,
                    'run_id': run_id,
                    'duracion_ms': int((time.monotonic() - started) * 1000),
                    'truncated': stdout_truncated or stderr_truncated,
                }

            (stdout_raw, stdout_overflow), (stderr_raw, stderr_overflow) = await asyncio.gather(stdout_task, stderr_task)
            duration = int((time.monotonic() - started) * 1000)
            stdout, stdout_truncated = _decode_bounded_output(stdout_raw, stdout_overflow)
            stderr, stderr_truncated = _decode_bounded_output(stderr_raw, stderr_overflow)
            if entry['cancelled']:
                return {
                    'ok': False,
                    'cancelled': True,
                    'error': 'Cancelado',
                    'stdout': stdout,
                    'stderr': stderr,
                    'run_id': run_id,
                    'duracion_ms': duration,
                    'truncated': stdout_truncated or stderr_truncated,
                }

            return {
                'ok': proc.returncode == 0,
                'code': proc.returncode,
                'stdout': stdout,
                'stderr': stderr,
                'run_id': run_id,
                'duracion_ms': duration,
                'truncated': stdout_truncated or stderr_truncated,
            }
        finally:
            ACTIVE_RUNS.pop(run_id, None)
            if proc.returncode is None:
                await _terminate_process(proc)


@post('/runtime/code/run')
async def code_run(data: dict) -> dict:
    return await execute_code(data)


@post('/runtime/code/cancel')
async def code_cancel(data: dict) -> dict:
    run_id = str(data.get('run_id') or '').strip()
    entry = ACTIVE_RUNS.get(run_id)
    if not run_id or not entry:
        return {'ok': False, 'cancelled': False, 'run_id': run_id, 'error': 'Ejecución no encontrada'}
    entry['cancelled'] = True
    proc = entry.get('proc')
    if proc is not None:
        await _terminate_process(proc)
    return {'ok': True, 'cancelled': True, 'run_id': run_id}


CODE_RUNNER_ROUTES = [code_run, code_cancel]

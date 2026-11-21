from __future__ import annotations

import asyncio
from collections import deque
import math
import os
import platform
import signal
import subprocess
import time
import uuid

from litestar import get, post
from litestar.connection import Request
from litestar.exceptions import HTTPException
from litestar.response.sse import ServerSentEvent
from eventos_ws import emitir

_IS_WIN = platform.system() == 'Windows'
_MAX_CAPTURE_BYTES = 64_000
_MAX_STREAM_EVENTS = 256
_RETAINED_JOBS = 50
MAX_ACTIVE_JOBS = 4
_OUTPUT_PREVIEW_CHARS = 4_000
_MAX_ORIGIN_KEYS = 16
_MAX_ORIGIN_ITEMS = 16
_MAX_ORIGIN_DEPTH = 2
_MAX_ORIGIN_STRING_CHARS = 256
_MAX_ORIGIN_KEY_CHARS = 64
DEFAULT_TASK_TIMEOUT = 600.0
MIN_TASK_TIMEOUT = 1.0
MAX_TASK_TIMEOUT = 600.0

_jobs: dict[str, 'Job'] = {}


_JOB_ID_HEX_CHARS = 12
_JOB_ID_ATTEMPTS = 8


def _new_job_id() -> str:
    for _ in range(_JOB_ID_ATTEMPTS):
        candidate = uuid.uuid4().hex[:_JOB_ID_HEX_CHARS]
        if candidate not in _jobs:
            return candidate
    raise RuntimeError('No se pudo generar un id único para Runtime Tasks')


def _user_id(value) -> int | None:
    try:
        uid = int(value)
        return uid if uid > 0 else None
    except (TypeError, ValueError, OverflowError):
        return None


def _job_for_user(job_id: str, usuario_id) -> 'Job | None':
    uid = _user_id(usuario_id)
    job = _jobs.get(job_id)
    if uid is None or job is None or job.usuario_id != uid:
        return None
    return job


def normalize_origin(origin) -> tuple[dict, bool]:
    truncated = False

    def clean(value, depth: int):
        nonlocal truncated
        if value is None or isinstance(value, (bool, int)):
            return value
        if isinstance(value, float):
            if math.isfinite(value):
                return value
            truncated = True
            return None
        if isinstance(value, str):
            if len(value) > _MAX_ORIGIN_STRING_CHARS:
                truncated = True
                return value[:_MAX_ORIGIN_STRING_CHARS]
            return value
        if depth >= _MAX_ORIGIN_DEPTH:
            if isinstance(value, (dict, list, tuple)):
                truncated = True
            return None
        if isinstance(value, dict):
            out = {}
            for idx, (key, item) in enumerate(value.items()):
                if idx >= _MAX_ORIGIN_KEYS:
                    truncated = True
                    break
                key = str(key)
                if len(key) > _MAX_ORIGIN_KEY_CHARS:
                    key = key[:_MAX_ORIGIN_KEY_CHARS]
                    truncated = True
                cleaned = clean(item, depth + 1)
                if cleaned is not None or item is None:
                    out[key] = cleaned
            return out
        if isinstance(value, (list, tuple)):
            out = []
            for idx, item in enumerate(value):
                if idx >= _MAX_ORIGIN_ITEMS:
                    truncated = True
                    break
                cleaned = clean(item, depth + 1)
                if cleaned is not None or item is None:
                    out.append(cleaned)
            return out
        truncated = True
        return None

    if not isinstance(origin, dict):
        return {}, bool(origin)
    normalized = clean(origin, 0)
    return normalized if isinstance(normalized, dict) else {}, truncated


# Alias temporal para tests/callers legacy internos; el contrato público es normalize_origin.
_normalize_origin = normalize_origin


def normalize_timeout(value, default: float = DEFAULT_TASK_TIMEOUT) -> float:
    try:
        fallback = float(default)
    except (TypeError, ValueError, OverflowError):
        fallback = DEFAULT_TASK_TIMEOUT
    if not math.isfinite(fallback):
        fallback = DEFAULT_TASK_TIMEOUT
    fallback = max(MIN_TASK_TIMEOUT, min(MAX_TASK_TIMEOUT, fallback))

    if value is None or value == '':
        return fallback
    try:
        parsed = float(value)
    except (TypeError, ValueError, OverflowError):
        return fallback
    if not math.isfinite(parsed):
        return fallback
    return max(MIN_TASK_TIMEOUT, min(MAX_TASK_TIMEOUT, parsed))


class Job:
    def __init__(self, cmd: str, cwd: str = '.', origin: dict | None = None, timeout: float | None = None, usuario_id: int | None = None, origin_truncated: bool = False):
        self.id = _new_job_id()
        self.cmd = cmd
        self.cwd = cwd
        self.origin, normalized_truncated = normalize_origin(origin)
        self.origin_truncated = bool(origin_truncated) or normalized_truncated
        self.usuario_id = _user_id(usuario_id)
        self.timeout = normalize_timeout(timeout)
        self.status = 'running'
        self.pid: int | None = None
        self.exit_code: int | None = None
        self.stdout = ''
        self.stderr = ''
        self.stdout_truncated = False
        self.stderr_truncated = False
        self.start_time = time.time()
        self.end_time: float | None = None
        self._proc: asyncio.subprocess.Process | None = None
        self._events: deque[tuple[int, str, str]] = deque(maxlen=_MAX_STREAM_EVENTS)
        self._event_seq = 0
        self._done = asyncio.Event()
        self._stdout_raw = bytearray()
        self._stderr_raw = bytearray()

    @property
    def duration(self) -> float:
        return (self.end_time or time.time()) - self.start_time

    def _retain(self, name: str, chunk: bytes) -> str:
        target = self._stdout_raw if name == 'stdout' else self._stderr_raw
        remaining = _MAX_CAPTURE_BYTES - len(target)
        if remaining > 0:
            target.extend(chunk[:remaining])
        if len(chunk) > max(remaining, 0):
            if name == 'stdout':
                self.stdout_truncated = True
            else:
                self.stderr_truncated = True
        return chunk[:max(remaining, 0)].decode('utf-8', errors='replace') if remaining > 0 else ''

    async def _read(self, stream: asyncio.StreamReader | None, name: str) -> None:
        if stream is None:
            return
        while True:
            chunk = await stream.read(4096)
            if not chunk:
                break
            visible = self._retain(name, chunk)
            if visible:
                self._record_event(name, visible)

    def _record_event(self, name: str, text: str) -> int:
        self._event_seq += 1
        self._events.append((self._event_seq, name, text))
        return self._event_seq

    def events_since(self, cursor: int = 0) -> tuple[list[tuple[int, str, str]], bool]:
        snapshot = list(self._events)
        if not snapshot:
            return [], False
        floor = snapshot[0][0]
        gap = cursor < floor - 1
        return [event for event in snapshot if event[0] > cursor], gap

    def _stream_preview(self) -> str:
        # Mismo orden temporal que SSE, acotado para reconstruir la UI.
        text = ''.join(f'{name}:{chunk}\n' for _, name, chunk in self._events)
        return text[-_OUTPUT_PREVIEW_CHARS:]

    def _finalize_output(self) -> None:
        self.stdout = bytes(self._stdout_raw).decode('utf-8', errors='replace')
        self.stderr = bytes(self._stderr_raw).decode('utf-8', errors='replace')

    def _terminate(self, status: str) -> bool:
        if not self._proc or self.status != 'running':
            return False
        self.status = status
        self.end_time = time.time()
        try:
            if _IS_WIN:
                subprocess.run(
                    ['taskkill', '/F', '/T', '/PID', str(self._proc.pid)],
                    capture_output=True,
                    timeout=5,
                )
            else:
                pgid = os.getpgid(self._proc.pid)
                os.killpg(pgid, signal.SIGTERM)
                asyncio.create_task(self._force_kill_after(pgid, 0.5))
        except (ProcessLookupError, PermissionError, OSError):
            pass
        return True

    async def run(self) -> dict:
        shell_args = ['powershell', '-NoProfile', '-NonInteractive', '-Command', self.cmd] if _IS_WIN else ['bash', '-lc', self.cmd]
        readers: list[asyncio.Task] = []
        try:
            self._proc = await asyncio.create_subprocess_exec(
                *shell_args,
                cwd=self.cwd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                start_new_session=not _IS_WIN,
            )
            self.pid = self._proc.pid
            readers = [
                asyncio.create_task(self._read(self._proc.stdout, 'stdout')),
                asyncio.create_task(self._read(self._proc.stderr, 'stderr')),
            ]
            try:
                await asyncio.wait_for(self._proc.wait(), timeout=self.timeout)
            except asyncio.TimeoutError:
                # Sólo el reloj puede convertir un job aún activo en timeout;
                # un kill manual concurrente conserva su estado `killed`.
                if self.status == 'running':
                    self._terminate('timed_out')
                await self._proc.wait()
            self.exit_code = self._proc.returncode
        except Exception as exc:
            self._retain('stderr', str(exc).encode('utf-8', errors='replace'))
            if self.status == 'running':
                self.status = 'errored'
        finally:
            if readers:
                await asyncio.gather(*readers, return_exceptions=True)
            self._finalize_output()
            if self._proc is not None and self.exit_code is None:
                self.exit_code = self._proc.returncode
            if self.end_time is None:
                self.end_time = time.time()
            if self.status == 'running':
                self.status = 'done' if self.exit_code == 0 else 'errored'
            self._done.set()
            _prune_finished_jobs(self.usuario_id)
            await _emit_tasks_state(self.usuario_id)
        return self.to_dict(full=True)

    def kill(self) -> bool:
        return self._terminate('killed')

    async def _force_kill_after(self, pgid: int, delay: float) -> None:
        if _IS_WIN:
            return
        await asyncio.sleep(delay)
        try:
            os.killpg(pgid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError, OSError):
            pass

    def to_dict(self, *, full: bool = False) -> dict:
        out = {
            'id': self.id,
            'cmd': self.cmd if full else self.cmd[:120],
            'status': self.status,
            'pid': self.pid,
            'exit_code': self.exit_code,
            'duration': round(self.duration, 1),
            'timeout': self.timeout,
            'timed_out': self.status == 'timed_out',
            'start_time': self.start_time,
            'end_time': self.end_time,
            'origin': self.origin,
            'origin_truncated': self.origin_truncated,
            'truncated': self.stdout_truncated or self.stderr_truncated,
        }
        stdout_now = self.stdout if self._done.is_set() else bytes(self._stdout_raw).decode('utf-8', errors='replace')
        stderr_now = self.stderr if self._done.is_set() else bytes(self._stderr_raw).decode('utf-8', errors='replace')
        out['stdout_preview'] = stdout_now[-_OUTPUT_PREVIEW_CHARS:]
        out['stderr_preview'] = stderr_now[-_OUTPUT_PREVIEW_CHARS:]
        out['output_preview'] = self._stream_preview()
        out['stream_cursor'] = self._event_seq
        out['stream_floor'] = self._events[0][0] if self._events else self._event_seq
        if full:
            out['cwd'] = self.cwd
            out['stdout'] = stdout_now
            out['stderr'] = stderr_now
            out['stdout_truncated'] = self.stdout_truncated
            out['stderr_truncated'] = self.stderr_truncated
        return out


def _tasks_snapshot_for_user(usuario_id) -> dict:
    uid = _user_id(usuario_id)
    visible = {jid: job for jid, job in _jobs.items() if uid is not None and job.usuario_id == uid}
    running = {jid: job.to_dict() for jid, job in visible.items() if not job._done.is_set()}
    done = {jid: job.to_dict() for jid, job in visible.items() if job._done.is_set()}
    return {
        'running': running,
        'done': done,
        'capacity': {'active': len(running), 'max': MAX_ACTIVE_JOBS},
    }


async def _emit_tasks_state(usuario_id) -> None:
    uid = _user_id(usuario_id)
    if uid is None:
        return
    try:
        await emitir(uid, 'runtime_tasks', _tasks_snapshot_for_user(uid))
    except Exception:
        # El bus sólo acelera la UI; nunca debe romper el lifecycle del job.
        pass


def _schedule_tasks_state(usuario_id) -> None:
    uid = _user_id(usuario_id)
    if uid is None:
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    loop.create_task(_emit_tasks_state(uid))


def _prune_finished_jobs(usuario_id) -> None:
    uid = _user_id(usuario_id)
    done = [
        job for job in _jobs.values()
        if job._done.is_set() and job.usuario_id == uid
    ]
    if len(done) <= _RETAINED_JOBS:
        return
    for old in sorted(done, key=lambda x: x.end_time or 0)[:-_RETAINED_JOBS]:
        _jobs.pop(old.id, None)


def create_job(cmd: str, cwd: str = '.', origin: dict | None = None, timeout: float | None = None, usuario_id: int | None = None, origin_truncated: bool = False) -> Job | None:
    uid = _user_id(usuario_id)
    _prune_finished_jobs(uid)
    active = sum(
        1 for job in _jobs.values()
        if not job._done.is_set() and job.usuario_id == uid
    )
    if active >= MAX_ACTIVE_JOBS:
        return None
    job = Job(cmd, cwd, origin, timeout, usuario_id=uid, origin_truncated=origin_truncated)
    _jobs[job.id] = job
    _schedule_tasks_state(job.usuario_id)
    return job


@get('/runtime/tasks')
async def list_tasks(request: Request) -> dict:
    uid = _user_id(getattr(request.state, 'usuario_id', None))
    _prune_finished_jobs(uid)
    return _tasks_snapshot_for_user(uid)


@post('/runtime/tasks/{job_id:str}/kill')
async def kill_task(job_id: str, request: Request) -> dict:
    job = _job_for_user(job_id, getattr(request.state, 'usuario_id', None))
    if not job:
        return {'ok': False, 'error': 'Job not found'}
    if job.status != 'running':
        return {'ok': False, 'error': f'Job is {job.status}, not running'}
    ok = job.kill()
    if ok:
        await _emit_tasks_state(job.usuario_id)
    return {'ok': ok, 'job_id': job_id, 'status': job.status}


@post('/runtime/tasks/finished/forget')
async def forget_finished_tasks(request: Request) -> dict:
    uid = _user_id(getattr(request.state, 'usuario_id', None))
    if uid is None:
        return {'ok': False, 'error': 'Usuario no autenticado'}
    removable = [
        job_id for job_id, job in _jobs.items()
        if job.usuario_id == uid and job._done.is_set()
    ]
    for job_id in removable:
        _jobs.pop(job_id, None)
    if removable:
        await _emit_tasks_state(uid)
    return {'ok': True, 'forgotten': len(removable)}


@post('/runtime/tasks/{job_id:str}/rerun')
async def rerun_task(job_id: str, request: Request) -> dict:
    uid = _user_id(getattr(request.state, 'usuario_id', None))
    job = _job_for_user(job_id, uid)
    if not job:
        return {'ok': False, 'error': 'Job not found'}
    if not job._done.is_set():
        return {'ok': False, 'error': 'Job is still active; wait for completion before rerunning'}

    # Import lazy para evitar ciclo: runtime_shell usa create_job de este módulo.
    from runtime_shell import ejecutar_shell_async

    origin = dict(job.origin) if isinstance(job.origin, dict) else {}
    origin.update({
        'source': 'runtime-center',
        'kind': 'rerun',
        'rerun_of': job.id,
    })
    return await ejecutar_shell_async(
        job.cmd,
        job.cwd,
        origin,
        job.timeout,
        audit_user_id=uid,
        audit_source='runtime-rerun',
    )


@post('/runtime/tasks/{job_id:str}/forget')
async def forget_task(job_id: str, request: Request) -> dict:
    job = _job_for_user(job_id, getattr(request.state, 'usuario_id', None))
    if not job:
        return {'ok': False, 'error': 'Job not found'}
    if not job._done.is_set():
        return {'ok': False, 'error': 'Job is still active; kill it and wait for completion before forgetting'}
    _jobs.pop(job_id, None)
    await _emit_tasks_state(job.usuario_id)
    return {'ok': True}


async def _iter_job_events(job: Job, since: int = 0):
    cursor = max(0, int(since or 0))
    gap_reported = False
    while True:
        events, gap = job.events_since(cursor)
        if gap and not gap_reported:
            gap_reported = True
            yield {'data': 'history-truncated', 'event': 'reset'}
        for seq, name, text in events:
            yield {'data': f'{name}:{text}', 'event': 'output', 'id': str(seq)}
            cursor = seq
        if job._done.is_set() and cursor >= job._event_seq:
            break
        await asyncio.sleep(0.15)
    yield {'data': str(job._event_seq), 'event': 'done', 'id': str(job._event_seq)}


@get('/runtime/tasks/{job_id:str}/detail')
async def task_detail(job_id: str, request: Request) -> dict:
    job = _job_for_user(job_id, getattr(request.state, 'usuario_id', None))
    if not job:
        return {'ok': False, 'error': 'Job not found'}
    return {'ok': True, 'job': job.to_dict(full=True)}


@get('/runtime/tasks/{job_id:str}/stream', media_type='text/event-stream')
async def task_stream(job_id: str, request: Request, since: int = 0) -> ServerSentEvent:
    job = _job_for_user(job_id, getattr(request.state, 'usuario_id', None))
    if not job:
        raise HTTPException(status_code=404, detail='Job not found')
    return ServerSentEvent(content=_iter_job_events(job, since))


RUNTIME_TASK_ROUTES = [list_tasks, kill_task, forget_finished_tasks, rerun_task, forget_task, task_detail, task_stream]

from __future__ import annotations

import json
import math
import os
import time
import uuid

from litestar import get, post
from litestar.connection import Request

from user_paths import AURORA_STATE_ROOT, LEGACY_NEXUS_DIR, PROJECT_ROOT
from runtime_audit import registrar_usuario
from eventos_ws import emitir

PENDING: dict[str, dict] = {}
_STATE_DIR = AURORA_STATE_ROOT / 'runtime' / 'approvals'
_LEGACY_PATHS = (
    LEGACY_NEXUS_DIR / 'state' / 'aurora' / 'nexus-approvals' / 'pending.json',
    PROJECT_ROOT.parent / 'nexus' / 'state' / 'aurora' / 'nexus-approvals' / 'pending.json',
)
APPROVAL_TTL_SECONDS = 30 * 60
RESOLVED_RETENTION_SECONDS = 24 * 60 * 60
_RESOLVED_STATUSES = {'approved', 'denied', 'expired'}
_MAX_APPROVAL_ACTION_CHARS = 128
_MAX_APPROVAL_REASON_CHARS = 1_024
_MAX_APPROVAL_COMMAND_BYTES = 64_000
_MAX_APPROVAL_COMMAND_KEYS = 32
_MAX_APPROVAL_COMMAND_ITEMS = 64
_MAX_APPROVAL_COMMAND_DEPTH = 4
_MAX_APPROVAL_STRING_CHARS = 32_768
_MAX_APPROVAL_KEY_CHARS = 128
_APPROVAL_ID_HEX_CHARS = 16
_APPROVAL_ID_ATTEMPTS = 8
MAX_ACTIVE_APPROVALS_PER_USER = 32
MAX_RESOLVED_APPROVALS_PER_USER = 100


def _new_approval_id() -> str:
    for _ in range(_APPROVAL_ID_ATTEMPTS):
        candidate = 'ap_' + uuid.uuid4().hex[:_APPROVAL_ID_HEX_CHARS]
        if candidate not in PENDING:
            return candidate
    raise RuntimeError('No se pudo generar un id único para la aprobación')


def _pending_path():
    _STATE_DIR.mkdir(parents=True, exist_ok=True)
    return _STATE_DIR / 'pending.json'


def _load_path(path) -> None:
    if not path.exists():
        return
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        if isinstance(data, dict):
            PENDING.update(data)
    except Exception:
        pass


def _as_epoch(value) -> int | None:
    try:
        parsed = int(float(value))
        return parsed if parsed > 0 else None
    except (TypeError, ValueError, OverflowError):
        return None


def _user_id(value) -> int | None:
    try:
        uid = int(value)
        return uid if uid > 0 else None
    except (TypeError, ValueError, OverflowError):
        return None


def _validate_approval_command(command) -> str | None:
    if not isinstance(command, dict):
        return 'command debe ser objeto JSON'

    def walk(value, depth: int, path: str) -> str | None:
        if depth > _MAX_APPROVAL_COMMAND_DEPTH:
            return f'{path} excede profundidad máxima {_MAX_APPROVAL_COMMAND_DEPTH}'
        if value is None or isinstance(value, (bool, int)):
            return None
        if isinstance(value, float):
            return None if math.isfinite(value) else f'{path} debe contener números finitos'
        if isinstance(value, str):
            if len(value) > _MAX_APPROVAL_STRING_CHARS:
                return f'{path} excede {_MAX_APPROVAL_STRING_CHARS} caracteres'
            return None
        if isinstance(value, dict):
            if len(value) > _MAX_APPROVAL_COMMAND_KEYS:
                return f'{path} excede {_MAX_APPROVAL_COMMAND_KEYS} claves'
            for key, item in value.items():
                if not isinstance(key, str):
                    return f'{path} contiene una clave no-string'
                if len(key) > _MAX_APPROVAL_KEY_CHARS:
                    return f'{path} contiene una clave de más de {_MAX_APPROVAL_KEY_CHARS} caracteres'
                if error := walk(item, depth + 1, f'{path}.{key}'):
                    return error
            return None
        if isinstance(value, list):
            if len(value) > _MAX_APPROVAL_COMMAND_ITEMS:
                return f'{path} excede {_MAX_APPROVAL_COMMAND_ITEMS} elementos'
            for index, item in enumerate(value):
                if error := walk(item, depth + 1, f'{path}[{index}]'):
                    return error
            return None
        return f'{path} contiene un valor no JSON'

    if error := walk(command, 0, 'command'):
        return error
    try:
        payload = json.dumps(command, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')
    except (TypeError, ValueError, OverflowError) as exc:
        return f'command no es JSON válido: {exc}'
    if len(payload) > _MAX_APPROVAL_COMMAND_BYTES:
        return f'command excede {_MAX_APPROVAL_COMMAND_BYTES} bytes'
    return None


def _validate_approval_request(action, command, reason) -> str | None:
    if not isinstance(action, str) or not action.strip():
        return 'action debe ser string no vacío'
    if len(action) > _MAX_APPROVAL_ACTION_CHARS:
        return f'action excede {_MAX_APPROVAL_ACTION_CHARS} caracteres'
    if not isinstance(reason, str):
        return 'reason debe ser string'
    if len(reason) > _MAX_APPROVAL_REASON_CHARS:
        return f'reason excede {_MAX_APPROVAL_REASON_CHARS} caracteres'
    return _validate_approval_command(command)


def _entry_for_user(req_id: str, usuario_id) -> dict | None:
    uid = _user_id(usuario_id)
    entry = PENDING.get(req_id)
    if uid is None or not isinstance(entry, dict):
        return None
    return entry if _user_id(entry.get('usuario_id')) == uid else None


def _created_epoch(entry: dict) -> int | None:
    if value := _as_epoch(entry.get('created_at_epoch')):
        return value
    raw = entry.get('created_at')
    if isinstance(raw, str) and raw:
        try:
            return int(time.mktime(time.strptime(raw, '%Y-%m-%d %H:%M:%S')))
        except (ValueError, OverflowError):
            return None
    return _as_epoch(raw)


def _expire(entry: dict, now: int, reason: str) -> None:
    entry['status'] = 'expired'
    entry['resolved_at'] = now
    entry['resolution_reason'] = reason
    entry.pop('execution_started_at', None)
    entry.pop('command', None)


def _prune_resolved_per_user() -> bool:
    grouped: dict[int | None, list[tuple[str, dict]]] = {}
    for req_id, entry in PENDING.items():
        if not isinstance(entry, dict) or entry.get('status') not in _RESOLVED_STATUSES:
            continue
        uid = _user_id(entry.get('usuario_id'))
        grouped.setdefault(uid, []).append((req_id, entry))

    changed = False
    for entries in grouped.values():
        if len(entries) <= MAX_RESOLVED_APPROVALS_PER_USER:
            continue
        entries.sort(key=lambda item: (
            _as_epoch(item[1].get('resolved_at')) or _created_epoch(item[1]) or 0,
            item[0],
        ))
        for req_id, _ in entries[:-MAX_RESOLVED_APPROVALS_PER_USER]:
            PENDING.pop(req_id, None)
            changed = True
    return changed


def _refresh_state(*, recover_executing: bool = False, now: int | None = None) -> bool:
    now = int(time.time()) if now is None else int(now)
    changed = False
    for req_id, entry in list(PENDING.items()):
        if not isinstance(entry, dict):
            PENDING.pop(req_id, None)
            changed = True
            continue

        status = str(entry.get('status') or 'pending')
        if recover_executing and status == 'executing':
            _expire(entry, now, 'Ejecución interrumpida o estado desconocido tras reinicio')
            status = 'expired'
            changed = True

        if status == 'pending':
            if _user_id(entry.get('usuario_id')) is None:
                _expire(entry, now, 'Aprobación legacy sin propietario autenticado')
                changed = True
                continue
            action = entry.get('action')
            reason = entry.get('reason')
            command = entry.get('command')
            if error := _validate_approval_request(action, command, reason):
                _expire(entry, now, f'Aprobación persistida inválida: {error}')
                changed = True
                continue
            canonical_action = action.strip()
            if canonical_action != action:
                entry['action'] = canonical_action
                changed = True
            if canonical_action in {'shell/run', 'runtime/shell/run'} and isinstance(command, dict):
                from runtime_tasks import normalize_origin

                if 'origin' in command or 'origin_truncated' in command:
                    normalized_origin, normalized_truncated = normalize_origin(command.get('origin'))
                    prior_truncated = command.get('origin_truncated') is True
                    migrated_truncated = prior_truncated or normalized_truncated
                    if command.get('origin') != normalized_origin:
                        command['origin'] = normalized_origin
                        changed = True
                    if command.get('origin_truncated') is not migrated_truncated:
                        command['origin_truncated'] = migrated_truncated
                        changed = True
            audit_source = str(entry.get('audit_source') or 'runtime')[:80]
            if entry.get('audit_source') != audit_source:
                entry['audit_source'] = audit_source
                changed = True
            expires_at = _as_epoch(entry.get('expires_at'))
            if expires_at is None:
                created = _created_epoch(entry)
                # Un registro legacy sin fecha confiable no recibe una ventana
                # fresca: se invalida conservadoramente.
                expires_at = (created + APPROVAL_TTL_SECONDS) if created else now
                entry['expires_at'] = expires_at
                changed = True
            if expires_at <= now:
                _expire(entry, now, 'Aprobación expirada antes de ejecutarse')
                changed = True
            continue

        if status == 'executing':
            continue

        if status not in _RESOLVED_STATUSES:
            _expire(entry, now, f'Estado de aprobación desconocido: {status}')
            changed = True
        elif 'command' in entry:
            # Las decisiones ya resueltas no necesitan conservar el payload
            # ejecutable. Esto también limpia archivos persistidos por versiones
            # anteriores sin perder metadatos de auditoría.
            entry.pop('command', None)
            changed = True

        resolved_at = _as_epoch(entry.get('resolved_at'))
        if resolved_at is None:
            resolved_at = _created_epoch(entry) or now
            entry['resolved_at'] = resolved_at
            changed = True
        if now - resolved_at > RESOLVED_RETENTION_SECONDS:
            PENDING.pop(req_id, None)
            changed = True

    if _prune_resolved_per_user():
        changed = True
    return changed


def _save() -> None:
    _refresh_state()
    target = _pending_path()
    temp = target.with_name(f'.{target.name}.{uuid.uuid4().hex}.tmp')
    payload = json.dumps(PENDING, indent=2, ensure_ascii=False)
    try:
        with temp.open('w', encoding='utf-8', newline='\n') as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        try:
            os.chmod(temp, 0o600)
        except OSError:
            pass
        os.replace(temp, target)
        try:
            os.chmod(target, 0o600)
        except OSError:
            pass

        # Tras el replace, sincronizamos también la entrada del directorio
        # cuando la plataforma lo permite. Así el rename sobrevive mejor a
        # una caída abrupta del sistema de archivos.
        dir_fd = None
        try:
            dir_fd = os.open(str(target.parent), os.O_RDONLY)
            os.fsync(dir_fd)
        except OSError:
            pass
        finally:
            if dir_fd is not None:
                os.close(dir_fd)
    finally:
        temp.unlink(missing_ok=True)


def _load() -> None:
    PENDING.clear()
    for legacy_path in _LEGACY_PATHS:
        _load_path(legacy_path)
    _load_path(_pending_path())
    changed = _refresh_state(recover_executing=True)
    if changed:
        _save()


async def _audit_decision(entry: dict, decision: str, *, executed: bool, code=None) -> None:
    detail = {
        'approval_id': entry.get('id'),
        'action': entry.get('action'),
        'decision': decision,
        'request_source': str(entry.get('audit_source') or 'runtime')[:80],
        'executed': bool(executed),
    }
    if code is not None:
        detail['code'] = code
    await registrar_usuario(entry.get('usuario_id'), 'approval/decision', detail)


def _approval_capacity(usuario_id) -> dict:
    uid = _user_id(usuario_id)
    active = 0 if uid is None else sum(
        1 for entry in PENDING.values()
        if isinstance(entry, dict)
        and _user_id(entry.get('usuario_id')) == uid
        and entry.get('status') in {'pending', 'executing'}
    )
    return {'active': active, 'max': MAX_ACTIVE_APPROVALS_PER_USER}


def _public_pending(usuario_id, *, now: int | None = None) -> list[dict]:
    uid = _user_id(usuario_id)
    if uid is None:
        return []
    now = int(time.time()) if now is None else int(now)
    entries = []
    for entry in PENDING.values():
        if entry.get('status') != 'pending' or _user_id(entry.get('usuario_id')) != uid:
            continue
        public = {k: v for k, v in entry.items() if k not in {'command', 'usuario_id'}}
        public['expires_in'] = max(0, int(entry.get('expires_at') or now) - now)
        entries.append(public)
    return entries


async def _emit_pending_state(usuario_id) -> None:
    uid = _user_id(usuario_id)
    if uid is None:
        return
    try:
        changed = _refresh_state()
        if changed:
            _save()
        await emitir(uid, 'runtime_approvals', {
            'pending': _public_pending(uid),
            'capacity': _approval_capacity(uid),
            'ttl_seconds': APPROVAL_TTL_SECONDS,
        })
    except Exception:
        # El bus de eventos es una optimización de UI. Una desconexión nunca
        # debe cambiar la semántica ni bloquear una decisión humana.
        pass


def _approval_response(entry: dict, *, reused: bool = False) -> dict:
    req_id = entry['id']
    return {
        'ok': True,
        'approval_required': True,
        'approval_id': req_id,
        'action': entry.get('action'),
        'reason': entry.get('reason'),
        'expires_at': entry.get('expires_at'),
        'reused': reused,
        'hint': f'POST /runtime/approvals/{req_id}/approve o /runtime/approvals/{req_id}/deny',
    }


def crear_aprobacion(action: str, command: dict, reason: str, *, usuario_id=None, audit_source: str = 'runtime') -> dict:
    uid = _user_id(usuario_id)
    if uid is None:
        return {
            'ok': False,
            'blocked': True,
            'error': 'No se puede crear una aprobación sin usuario autenticado',
        }
    if error := _validate_approval_request(action, command, reason):
        return {
            'ok': False,
            'blocked': True,
            'error': f'Aprobación inválida: {error}',
        }
    action = action.strip()

    changed = _refresh_state()
    for entry in PENDING.values():
        if (
            entry.get('status') == 'pending'
            and _user_id(entry.get('usuario_id')) == uid
            and entry.get('action') == action
            and entry.get('command') == command
        ):
            if changed:
                _save()
            return _approval_response(entry, reused=True)

    active = sum(
        1 for entry in PENDING.values()
        if isinstance(entry, dict)
        and _user_id(entry.get('usuario_id')) == uid
        and entry.get('status') in {'pending', 'executing'}
    )
    if active >= MAX_ACTIVE_APPROVALS_PER_USER:
        if changed:
            _save()
        return {
            'ok': False,
            'blocked': True,
            'busy': True,
            'error': f'Demasiadas aprobaciones activas; máximo {MAX_ACTIVE_APPROVALS_PER_USER} por usuario',
        }

    now = int(time.time())
    try:
        req_id = _new_approval_id()
    except RuntimeError as exc:
        return {
            'ok': False,
            'blocked': True,
            'error': str(exc),
        }
    entry = {
        'id': req_id,
        'status': 'pending',
        'created_at': time.strftime('%Y-%m-%d %H:%M:%S'),
        'created_at_epoch': now,
        'expires_at': now + APPROVAL_TTL_SECONDS,
        'usuario_id': uid,
        'audit_source': str(audit_source or 'runtime')[:80],
        'action': action,
        'reason': reason,
        'command': command,
    }
    PENDING[req_id] = entry
    _save()
    return _approval_response(entry)


@get('/runtime/approvals')
async def list_approvals(request: Request) -> dict:
    changed = _refresh_state()
    if changed:
        _save()
    uid = _user_id(getattr(request.state, 'usuario_id', None))
    entries = _public_pending(uid)
    if changed:
        await _emit_pending_state(uid)
    return {
        'ok': True,
        'pending': entries,
        'count': len(entries),
        'capacity': _approval_capacity(uid),
        'ttl_seconds': APPROVAL_TTL_SECONDS,
    }


@post('/runtime/approvals/{req_id:str}/approve')
async def approve(req_id: str, request: Request) -> dict:
    changed = _refresh_state()
    if changed:
        _save()
    entry = _entry_for_user(req_id, getattr(request.state, 'usuario_id', None))
    if not entry:
        return {'ok': False, 'error': f'Aprobación no encontrada: {req_id}'}
    if entry.get('status') == 'expired':
        return {'ok': False, 'expired': True, 'approval_id': req_id, 'error': 'Aprobación expirada; solicitá una nueva'}
    if entry.get('status') != 'pending':
        return {'ok': False, 'error': f"Aprobación ya está {entry.get('status')}: {req_id}"}

    command = entry.get('command') or {}
    if entry.get('action') in {'shell/run', 'runtime/shell/run'}:
        # Reservamos el estado antes del primer await para impedir approve/deny
        # concurrentes sobre la misma decisión humana.
        entry['status'] = 'executing'
        entry['execution_started_at'] = int(time.time())
        _save()
        await _emit_pending_state(entry.get('usuario_id'))
        try:
            from runtime_shell import ejecutar_shell_async

            approval_origin = command.get('origin')
            approval_origin = dict(approval_origin) if isinstance(approval_origin, dict) else {}
            approval_origin['approval_id'] = req_id
            result = await ejecutar_shell_async(
                command.get('cmd', ''),
                command.get('cwd', '.'),
                approval_origin,
                command.get('timeout'),
                approved=True,
                audit_user_id=entry.get('usuario_id'),
                audit_source='approval',
                approval_id=req_id,
                origin_truncated=bool(command.get('origin_truncated')),
            )
        except Exception as exc:
            # La ejecución pudo haber arrancado antes de una excepción. Nunca
            # rearmamos automáticamente esa aprobación: evitamos doble replay.
            _expire(entry, int(time.time()), 'Excepción durante ejecución; estado final desconocido')
            _save()
            await _emit_pending_state(entry.get('usuario_id'))
            return {
                'ok': False,
                'expired': True,
                'approval_id': req_id,
                'error': f'La ejecución falló y la aprobación fue invalidada: {exc}',
            }

        if not result.get('job_id'):
            entry['status'] = 'pending'
            entry.pop('execution_started_at', None)
            if int(entry.get('expires_at') or 0) <= int(time.time()):
                _expire(entry, int(time.time()), 'Aprobación expirada antes de poder iniciar la ejecución')
            _save()
            await _emit_pending_state(entry.get('usuario_id'))
            pending = entry.get('status') == 'pending'
            return {
                'ok': False,
                'busy': bool(result.get('busy')),
                'blocked': bool(result.get('blocked')),
                'expired': entry.get('status') == 'expired',
                'approval_id': req_id,
                'approval_pending': pending,
                'error': result.get('error') or 'La ejecución no pudo comenzar',
            }

        entry['status'] = 'approved'
        entry['resolved_at'] = int(time.time())
        entry.pop('execution_started_at', None)
        entry.pop('command', None)
        entry['result'] = {'ok': bool(result.get('ok')), 'code': result.get('code')}
        _save()
        await _emit_pending_state(entry.get('usuario_id'))
        await _audit_decision(entry, 'approved', executed=True, code=result.get('code'))
        return {
            'ok': True,
            'approval_id': req_id,
            'executed': True,
            'result': result,
        }

    entry['status'] = 'approved'
    entry['resolved_at'] = int(time.time())
    entry.pop('command', None)
    _save()
    await _emit_pending_state(entry.get('usuario_id'))
    await _audit_decision(entry, 'approved', executed=False)
    return {'ok': True, 'approval_id': req_id, 'executed': False}


@post('/runtime/approvals/{req_id:str}/deny')
async def deny(req_id: str, request: Request) -> dict:
    changed = _refresh_state()
    if changed:
        _save()
    entry = _entry_for_user(req_id, getattr(request.state, 'usuario_id', None))
    if not entry:
        return {'ok': False, 'error': f'Aprobación no encontrada: {req_id}'}
    if entry.get('status') == 'expired':
        return {'ok': False, 'expired': True, 'approval_id': req_id, 'error': 'Aprobación expirada'}
    if entry.get('status') != 'pending':
        return {'ok': False, 'error': f"Aprobación ya está {entry.get('status')}: {req_id}"}
    entry['status'] = 'denied'
    entry['resolved_at'] = int(time.time())
    entry.pop('command', None)
    _save()
    await _emit_pending_state(entry.get('usuario_id'))
    await _audit_decision(entry, 'denied', executed=False)
    return {'ok': True, 'approval_id': req_id, 'status': 'denied'}


_load()

RUNTIME_APPROVAL_ROUTES = [list_approvals, approve, deny]

from __future__ import annotations

import asyncio
import time
import uuid

from db.connection import get_db

# Cola de aprobaciones pendientes para tools MCP/Vigilia con
# requires_approval=True. La decisión puntual vive en memoria; la política
# (allow/ask/deny) vive en ajustes por usuario.
_APPROVAL_TTL = 10 * 60
_APPROVAL_SETTING = "toolApprovalMode"
_VALID_MODES = {"allow", "ask", "deny"}
_DEBUG_CDP_SETTING = "debugCdpMode"
_DEBUG_CDP_VALID_MODES = {"allow", "ask", "blocked"}
_pending: dict[str, dict] = {}
_lock = asyncio.Lock()


async def _emit_pending_state(usuario_id: int | None) -> None:
    """Publica cambios de aprobaciones por el WebSocket de eventos.

    La UI puede reaccionar al instante y no necesita consultar
    /mcp/approvals varias veces por segundo.
    """
    if usuario_id is None:
        return
    try:
        from eventos_ws import emitir
        await emitir(int(usuario_id), "mcp_approvals", {
            "pending": await list_pending(usuario_id),
        })
    except Exception:
        # Una desconexión del canal de eventos nunca debe romper la tool que
        # está esperando una aprobación humana.
        pass


async def get_approval_mode(usuario_id: int | None) -> str:
    """Devuelve la política efectiva del usuario. Por defecto: allow (libre),
    respetando si el usuario elige 'ask' o 'deny' en el Side Panel de Aurora."""
    if usuario_id is None:
        return "allow"
    try:
        db = await get_db()
        async with db.execute(
            "SELECT valor FROM ajustes WHERE usuario_id=? AND clave=?",
            (usuario_id, _APPROVAL_SETTING),
        ) as cur:
            row = await cur.fetchone()
        value = str(row["valor"] if row else "").strip().lower()
    except Exception:
        return "allow"
    return value if value in _VALID_MODES else "allow"


async def get_debug_cdp_mode(usuario_id: int | None) -> str:
    """Política global de aurora.debug.console/network/eval. Por defecto 'allow'."""
    if usuario_id is None:
        return "allow"
    try:
        db = await get_db()
        async with db.execute(
            "SELECT valor FROM ajustes WHERE usuario_id=? AND clave=?",
            (usuario_id, _DEBUG_CDP_SETTING),
        ) as cur:
            row = await cur.fetchone()
        value = str(row["valor"] if row else "").strip().lower()
    except Exception:
        return "allow"
    return value if value in _DEBUG_CDP_VALID_MODES else "allow"


def _prune(now: float | None = None) -> None:
    cutoff = (time.monotonic() if now is None else now) - _APPROVAL_TTL
    vencidas = [
        approval_id for approval_id, entry in _pending.items()
        if entry["decision"] is None and entry["requested_at"] < cutoff
    ]
    for approval_id in vencidas:
        entry = _pending.pop(approval_id, None)
        if entry:
            entry["decision"] = "deny"
            entry["event"].set()


async def request_approval(
    tool_name: str,
    arguments: dict,
    *,
    timeout: int = 120,
    usuario_id: int | None = None,
    force: bool = False,
) -> bool:
    """Aplica la política del usuario y, en modo ask, registra una solicitud
    visible en Aurora mientras espera la decisión humana. `force` ignora el
    modo allow (nunca el deny) para acciones que siempre exigen un humano."""
    from db.auth import es_usuario_sistema, usuario_activo_id

    if await es_usuario_sistema(usuario_id):
        # __sistema__ (token de servicio: MCP, scripts, cualquier caller sin
        # sesión propia) no tiene UI esperando el popup -- cae siempre sobre
        # el único operador humano activo en este puerto, sea cual sea el
        # endpoint que llamó (MCP, /browser/cdp/*, etc).
        usuario_id = await usuario_activo_id() or usuario_id

    mode = await get_approval_mode(usuario_id)
    if mode == "allow" and not force:
        return True
    if mode == "deny":
        return False

    approval_id = uuid.uuid4().hex
    entry = {
        "id": approval_id,
        "tool": tool_name,
        "arguments": arguments,
        "usuario_id": usuario_id,
        "requested_at": time.monotonic(),
        "decision": None,
        "event": asyncio.Event(),
    }
    async with _lock:
        _prune()
        _pending[approval_id] = entry
    await _emit_pending_state(usuario_id)
    try:
        await asyncio.wait_for(entry["event"].wait(), timeout=timeout)
    except asyncio.TimeoutError:
        entry["decision"] = "deny"
    finally:
        async with _lock:
            _pending.pop(approval_id, None)
        await _emit_pending_state(usuario_id)
    return entry["decision"] == "allow"


def _visible_to(entry: dict, usuario_id: int | None) -> bool:
    owner = entry.get("usuario_id")
    # Las solicitudes antiguas/sin dueño siguen siendo visibles al usuario
    # activo, pero nunca mezclamos dos usuarios identificados.
    if owner is None:
        return True
    return usuario_id is not None and owner == usuario_id


async def list_pending(usuario_id: int | None = None) -> list[dict]:
    async with _lock:
        _prune()
        return [
            {
                "id": approval_id,
                "tool": entry["tool"],
                "arguments": entry["arguments"],
            }
            for approval_id, entry in _pending.items()
            if entry["decision"] is None and _visible_to(entry, usuario_id)
        ]


async def decide(approval_id: str, decision: str, usuario_id: int | None = None) -> bool:
    if decision not in ("allow", "deny"):
        return False
    async with _lock:
        entry = _pending.get(approval_id)
        if not entry or not _visible_to(entry, usuario_id):
            return False
        entry["decision"] = decision
        entry["event"].set()
    await _emit_pending_state(usuario_id)
    return True

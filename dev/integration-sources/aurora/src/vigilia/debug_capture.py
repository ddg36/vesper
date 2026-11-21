from __future__ import annotations

import asyncio
import time
from urllib.parse import urlparse

from litestar import post
from bounded_cache import BoundedTTLCache, retained_size

# Consola y red capturadas por chrome.debugger, empujadas por la extensión
# (fire-and-forget) apenas ocurren. La extensión solo captura y reenvía —
# no decide nada ni guarda nada durable; el buffer y la decisión de permiso
# viven acá, mismo principio que _vigilia_multipart/_vigilia_registro.
_DEBUG_TTL = 180
_DEBUG_MAX_ENTRIES = 200
_DEBUG_TAB_BYTES = 512 * 1024

_debug_console = BoundedTTLCache(max_bytes=4 * 1024 * 1024, max_entries=128, ttl=_DEBUG_TTL)
_debug_network = BoundedTTLCache(max_bytes=4 * 1024 * 1024, max_entries=128, ttl=_DEBUG_TTL)
_debug_lock = asyncio.Lock()


def _prune(buckets: dict[int, tuple[float, list[dict]]], now: float | None = None) -> None:
    cutoff = (time.monotonic() if now is None else now) - _DEBUG_TTL
    expired = [tab_id for tab_id, (stored_at, _) in buckets.items() if stored_at < cutoff]
    for tab_id in expired:
        buckets.pop(tab_id, None)


def _bounded_entries(existing: list[dict], incoming: list[dict]) -> list[dict]:
    # Keep newest entries. A single unbounded console argument must not defeat
    # the per-tab limit, even if the extension sends an unexpected payload.
    result = []
    remaining = _DEBUG_TAB_BYTES - 1024
    for entry in reversed((existing + incoming)[-_DEBUG_MAX_ENTRIES:]):
        size = retained_size(entry)
        if size > remaining:
            continue
        result.append(entry)
        remaining -= size
    return list(reversed(result))


def dominio_de(url: str) -> str:
    try:
        host = urlparse(str(url or "")).hostname or ""
    except ValueError:
        host = ""
    return host.lower()


async def append_console(tab_id: int, entries: list[dict]) -> None:
    limpias = [e for e in entries if isinstance(e, dict)][:100]
    if not limpias:
        return
    async with _debug_lock:
        _prune(_debug_console)
        _, existentes = _debug_console.get(tab_id, (0.0, []))
        existentes = _bounded_entries(existentes, limpias)
        _debug_console[tab_id] = (time.monotonic(), existentes)


async def append_network(tab_id: int, entries: list[dict]) -> None:
    limpias = [e for e in entries if isinstance(e, dict)][:100]
    if not limpias:
        return
    async with _debug_lock:
        _prune(_debug_network)
        _, existentes = _debug_network.get(tab_id, (0.0, []))
        existentes = _bounded_entries(existentes, limpias)
        _debug_network[tab_id] = (time.monotonic(), existentes)


async def leer_console(tab_id: int, limit: int = 200) -> list[dict]:
    async with _debug_lock:
        _prune(_debug_console)
        _, existentes = _debug_console.get(tab_id, (0.0, []))
        return list(existentes[-max(1, min(limit, _DEBUG_MAX_ENTRIES)):])


async def leer_network(tab_id: int, limit: int = 200) -> list[dict]:
    async with _debug_lock:
        _prune(_debug_network)
        _, existentes = _debug_network.get(tab_id, (0.0, []))
        return list(existentes[-max(1, min(limit, _DEBUG_MAX_ENTRIES)):])


async def hay_buffer(tab_id: int) -> bool:
    async with _debug_lock:
        _prune(_debug_console)
        _prune(_debug_network)
        return bool(_debug_console.get(tab_id, (0.0, []))[1]) or bool(_debug_network.get(tab_id, (0.0, []))[1])


async def limpiar(tab_id: int) -> None:
    async with _debug_lock:
        _debug_console.pop(tab_id, None)
        _debug_network.pop(tab_id, None)


def _validar_entradas(data: dict) -> tuple[int, list[dict]] | None:
    tab_id = data.get("tabId")
    if not isinstance(tab_id, int) or isinstance(tab_id, bool):
        return None
    entries = data.get("entries")
    if not isinstance(entries, list):
        return None
    return tab_id, entries


@post("/vigilia/debug/console/append")
async def vigilia_debug_console_append(data: dict) -> dict:
    parsed = _validar_entradas(data)
    if parsed is None:
        return {"ok": False, "error": "invalid_request"}
    tab_id, entries = parsed
    await append_console(tab_id, entries)
    return {"ok": True}


@post("/vigilia/debug/network/append")
async def vigilia_debug_network_append(data: dict) -> dict:
    parsed = _validar_entradas(data)
    if parsed is None:
        return {"ok": False, "error": "invalid_request"}
    tab_id, entries = parsed
    await append_network(tab_id, entries)
    return {"ok": True}


@post("/vigilia/debug/release")
async def vigilia_debug_release(data: dict) -> dict:
    tab_id = data.get("tabId")
    if not isinstance(tab_id, int) or isinstance(tab_id, bool):
        return {"ok": False, "error": "invalid_request"}
    await limpiar(tab_id)
    return {"ok": True}


DEBUG_CAPTURE_ROUTES = [vigilia_debug_console_append, vigilia_debug_network_append, vigilia_debug_release]

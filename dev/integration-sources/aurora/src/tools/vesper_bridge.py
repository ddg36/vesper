"""Optional, authenticated bridge from Aurora tool catalog to Vesper's native MCP server.

Only Vesper-owned capabilities are exposed here. Aurora's browser/CDP, capture,
agent, YouTube and Pi tools stay local. Disabled unless an explicit token is set.
"""
import asyncio
import itertools
import json
import os
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from .contract import ToolContract, schema
from .registry import register

REPO_ROOT = Path(__file__).resolve().parents[2]
TOKEN_FILE = REPO_ROOT / "user" / "config" / "vesper-mcp-token.txt"

# Explicit ownership: never relay CDP/browser/Pi/specialized tools to Vesper.
OWNED = (
    "notes.", "productivity.", "terminal.", "web.", "comfyui.",
    "grid.", "forge.",
)
DEFAULT_URL = "http://127.0.0.1:7780/api/mcp"
MAX_BYTES = 2_000_000
CATALOG_TTL = 300.0  # HTTP endpoint has no tools/list_changed notification stream.
_TOKEN_CACHE = (None, 0.0, "")
_CLIENT = None
_CATALOG_KEY = None
_CATALOG_NAMES = frozenset()
_CATALOG_EXPIRES = 0.0
_CATALOG_LOCK = asyncio.Lock()
_FAILED_ENDPOINT = None
_FAILED_UNTIL = 0.0
_REQUEST_IDS = itertools.count(1)


def _settings():
    global _TOKEN_CACHE
    env_val = os.environ.get("AURORA_VESPER_MCP_TOKEN")
    if env_val is not None:
        token = env_val.strip()
    else:
        # Token rotation is rechecked at most once/second. Authorization is
        # still checked by Vesper on every request; never cache grants here.
        cached_path, expires, token = _TOKEN_CACHE
        if cached_path != TOKEN_FILE or time.monotonic() >= expires:
            try:
                token = TOKEN_FILE.read_text(encoding="utf-8").strip()
            except OSError:
                token = ""
            _TOKEN_CACHE = (TOKEN_FILE, time.monotonic() + 1.0, token)
    url = os.environ.get("AURORA_VESPER_MCP_URL", DEFAULT_URL).strip()
    parsed = urlsplit(url)
    if parsed.scheme != "http" or parsed.hostname not in ("127.0.0.1", "localhost", "::1") or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("Vesper MCP must be an explicit loopback HTTP endpoint")
    if parsed.hostname == "localhost":
        url = parsed._replace(netloc="127.0.0.1" + (f":{parsed.port}" if parsed.port else "")).geturl()
    return url, token


def invalidate_catalog():
    """Explicit config/catalog change hook; no permission decisions cached."""
    global _CATALOG_KEY, _CATALOG_NAMES, _CATALOG_EXPIRES
    _CATALOG_KEY, _CATALOG_NAMES, _CATALOG_EXPIRES = None, frozenset(), 0.0


async def close_bridge():
    """Release persistent sockets during Aurora shutdown or isolated tests."""
    global _CLIENT, _FAILED_ENDPOINT, _FAILED_UNTIL, _CATALOG_LOCK
    client, _CLIENT = _CLIENT, None
    invalidate_catalog()
    _FAILED_ENDPOINT, _FAILED_UNTIL = None, 0.0
    if client is not None:
        await client.aclose()
    _CATALOG_LOCK = asyncio.Lock()


def _client():
    global _CLIENT
    if _CLIENT is None or _CLIENT.is_closed:
        # httpcore/asyncio sockets already enable TCP_NODELAY. One shared
        # async pool supports concurrent calls and cancellable network I/O.
        _CLIENT = httpx.AsyncClient(
            timeout=httpx.Timeout(25.0, connect=.3, pool=.3, write=5.0),
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=8,
                               keepalive_expiry=30.0),
            trust_env=False, follow_redirects=False,
        )
    return _CLIENT


async def _rpc(method, params):
    global _FAILED_ENDPOINT, _FAILED_UNTIL
    url, token = _settings()
    if not token:
        raise ValueError("Vesper bridge disabled: configure AURORA_VESPER_MCP_TOKEN for an MCP-paired Vesper session")
    key = (url, token)
    if _FAILED_ENDPOINT == key and time.monotonic() < _FAILED_UNTIL:
        raise RuntimeError("Vesper MCP unavailable; retry after the local bridge reconnects")
    request_id = next(_REQUEST_IDS)
    headers = {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    try:
        async with _client().stream("POST", url, json={"jsonrpc": "2.0", "id": request_id,
                "method": method, "params": params}, headers=headers) as response:
            if response.status_code != 200:
                if response.status_code in (401, 403):
                    invalidate_catalog()
                raise RuntimeError(f"Vesper MCP HTTP {response.status_code}")
            if int(response.headers.get("Content-Length", "0") or 0) > MAX_BYTES:
                raise ValueError("Vesper response exceeds size limit")
            raw = bytearray()
            async for chunk in response.aiter_bytes():
                if len(raw) + len(chunk) > MAX_BYTES:
                    raise ValueError("Vesper response exceeds size limit")
                raw.extend(chunk)
        result = json.loads(raw)
        if not isinstance(result, dict) or result.get("jsonrpc") != "2.0" or result.get("id") != request_id:
            raise ValueError("Invalid Vesper MCP response or mismatched request id")
        _FAILED_ENDPOINT, _FAILED_UNTIL = None, 0.0
        if "error" in result:
            invalidate_catalog()
            raise RuntimeError(str(result["error"].get("message", "MCP error")))
        if not isinstance(result.get("result"), dict):
            raise ValueError("Invalid Vesper MCP result")
        return result["result"]
    except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
        _FAILED_ENDPOINT, _FAILED_UNTIL = key, time.monotonic() + 1.0
        invalidate_catalog()
        raise RuntimeError("Vesper MCP unavailable; connection failed") from exc
    except httpx.HTTPError as exc:
        # Never retry tools/call after an uncertain outcome (possible write).
        raise RuntimeError("Vesper MCP transport failed; operation outcome may be unknown") from exc


async def _catalog(*, refresh=False):
    global _CATALOG_KEY, _CATALOG_NAMES, _CATALOG_EXPIRES
    key = _settings()
    if not refresh and _CATALOG_KEY == key and time.monotonic() < _CATALOG_EXPIRES:
        return _CATALOG_NAMES
    async with _CATALOG_LOCK:
        if not refresh and _CATALOG_KEY == key and time.monotonic() < _CATALOG_EXPIRES:
            return _CATALOG_NAMES
        reply = await _rpc("tools/list", {})
        names = frozenset(t["name"] for t in reply.get("tools", [])
                          if isinstance(t, dict) and _allowed(t.get("name")))
        _CATALOG_KEY, _CATALOG_NAMES = key, names
        _CATALOG_EXPIRES = time.monotonic() + CATALOG_TTL
        return names


def _allowed(name):
    return isinstance(name, str) and any(name.startswith(p) for p in OWNED)


async def bridge_status(args, caller):
    url, token = _settings()
    if not token:
        return {"ok": True, "configured": False, "reachable": False, "owner": "vesper", "url": url}
    try:
        names = sorted(await _catalog(refresh=bool(args.get("refresh", True))))
        return {"ok": True, "configured": True, "reachable": True, "owner": "vesper", "url": url, "tools": names}
    except Exception as exc:
        return {"ok": True, "configured": True, "reachable": False, "owner": "vesper", "url": url, "error": str(exc)}


async def bridge_call(args, caller):
    name = args["tool"]
    if not _allowed(name):
        raise ValueError("Tool not delegated to Vesper: " + name)
    # Cache capability names only. Vesper enforces live permissions per call.
    if name not in await _catalog():
        raise ValueError("Tool absent from Vesper catalog: " + name)
    result = await _rpc("tools/call", {"name": name, "arguments": args.get("arguments", {})})
    if result.get("isError"):
        return {"ok": False, "owner": "vesper", "tool": name, "error": result.get("content", [])}
    return {"ok": True, "owner": "vesper", "tool": name, "result": result.get("content", [])}


async def aurora_control_status(args, caller):
    """Read-only diagnostics for the Vesper control center."""
    from db.auth import usuario_activo_id
    from mcp import approvals
    uid = await usuario_activo_id()
    data = {
        "tool_approval_mode": await approvals.get_approval_mode(uid),
        "debug_cdp_mode": await approvals.get_debug_cdp_mode(uid),
        "pending_count": len(await approvals.list_pending(uid)),
        "read_only": True,
    }
    return {
        "ok": True,
        "text": json.dumps(data, ensure_ascii=False),
        "data": data,
    }


register(ToolContract(
    name="aurora.control.status", description="Read-only Aurora permissions status for the Vesper control center.",
    input_schema=schema({}), handler=aurora_control_status, tags=["mcp", "aurora", "read"],
))

register(ToolContract(
    name="aurora_vesper_status",
    description="Connection state and available Vesper-owned tools. Read-only; checks live by default; refresh=false reuses the cached catalog.",
    input_schema=schema({"refresh": {"type": "boolean"}}), handler=bridge_status,
    tags=["vesper", "bridge", "read", "mcp"],
))
register(ToolContract(
    name="aurora_vesper_call",
    description="Call a Vesper-owned tool using Vesper's paired MCP identity and permission gate. Requires explicit approval. Does not fall back to Aurora legacy storage.",
    input_schema=schema({
        "tool": {"type": "string"},
        "arguments": {"type": "object"},
    }, ["tool"]),
    handler=bridge_call, risk="medium", requires_approval=True,
    tags=["vesper", "bridge", "delegate", "mcp"],
    timeout=35,
))


# Explicitly named, Vesper-owned entries in Aurora's catalog. Their contracts
# are intentionally small: Vesper validates arguments and enforces permissions.
# Editing a legacy Aurora note is NOT an implicit cross-store operation.
ALIASES = {
    "vesper_scratchpad_list": ("notes.list", schema({}), False),
    "vesper_scratchpad_current": ("notes.current", schema({}), False),
    "vesper_scratchpad_read": ("notes.read", schema({"note_id": {"type": "string"}}, ["note_id"]), False),
    "vesper_scratchpad_search": ("notes.search", schema({"query": {"type": "string"}}, ["query"]), False),
    "vesper_scratchpad_append": ("notes.append", schema({
        "markdown": {"type": "string"}, "note_id": {"type": "string"},
        "title": {"type": "string"}, "after": {"type": "string"},
    }, ["markdown"]), True),
    "vesper_scratchpad_update_block": ("notes.update_block", schema({
        "block_id": {"type": "string"}, "text": {"type": "string"}, "type": {"type": "string"},
    }, ["block_id"]), True),
    "vesper_scratchpad_set_task": ("notes.set_task", schema({
        "block_id": {"type": "string"}, "checked": {"type": "boolean"}, "row": {"type": "integer"},
    }, ["block_id", "checked"]), True),
    "vesper_scratchpad_move_block": ("notes.move_block", schema({
        "block_id": {"type": "string"}, "after": {"type": "string"},
    }, ["block_id", "after"]), True),
    "vesper_scratchpad_delete_block": ("notes.delete_block", schema({
        "block_id": {"type": "string"},
    }, ["block_id"]), True),
    "vesper_scratchpad_update_row": ("notes.update_row", schema({
        "block_id": {"type": "string"}, "row": {"type": "integer"},
        "cells": {"type": "array", "items": {"type": "string"}},
    }, ["block_id", "row", "cells"]), True),
    "vesper_scratchpad_draw": ("notes.draw", schema({
        "block_id": {"type": "string"}, "rows": {"type": "array", "items": {"type": "string"}},
        "top": {"type": "integer"}, "left": {"type": "integer"}, "clear": {"type": "boolean"},
    }, ["block_id", "rows"]), True),
    "vesper_scratchpad_grid": ("notes.grid", schema({
        "block_id": {"type": "string"}, "ops": {"type": "array", "items": {"type": "object"}},
    }, ["block_id"]), True),
}


def _alias(tool_name):
    async def call(args, caller):
        return await bridge_call({"tool": tool_name, "arguments": args}, caller)
    return call


for alias, (target, contract, write) in ALIASES.items():
    register(ToolContract(
        name=alias,
        description=f"Vesper-owned {target}; reads/writes Vesper's canonical data only. No Aurora fallback.",
        input_schema=contract,
        handler=_alias(target),
        risk="medium" if write else "low",
        requires_approval=write,
        tags=["vesper", "bridge", "scratchpad", "write" if write else "read", "mcp"],
        timeout=35,
    ))

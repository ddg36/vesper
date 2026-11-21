#!/usr/bin/env python3
"""Adaptador MCP stdio -> Aurora HTTP. Un solo planificador para todos los agentes.

No implementa un segundo servidor de tools: cada línea JSON-RPC se reenvía
al núcleo MCP compartido, con sesión independiente por proceso stdio.
"""
import asyncio
from datetime import datetime
import json
import os
import secrets
from pathlib import Path
import sys

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from mcp_reply import compact_tool_content
TOKEN_PATH = ROOT / ".aurora-state" / "config" / "service-token.txt"
URL = os.environ.get("AURORA_MCP_URL", "http://127.0.0.1:7779/mcp")
MAX_PENDING = 256
MAX_LINE_BYTES = 4 * 1024 * 1024


def error(request_id, code, message):
    return {"jsonrpc": "2.0", "id": request_id,
            "error": {"code": code, "message": message}}


def send(data):
    # stdout está reservado exclusivamente al transporte MCP.
    print(json.dumps(data, ensure_ascii=False), flush=True)


def stamp_stdio_reply_time(rpc_response):
    """Actualiza la hora HTTP a la hora real de envío por stdout stdio."""
    result = rpc_response.get("result")
    if not isinstance(result, dict):
        return rpc_response
    now = datetime.now().astimezone()
    stamp = now.isoformat(timespec="seconds")
    meta = dict(result.get("_meta") or {})
    timing = dict(meta.get("aurora/timing") or {})
    timing.update({"responseReturnedAt": stamp,
                   "timezone": now.tzname() or now.strftime("%z")})
    meta["aurora/timing"] = timing
    task = meta.get("aurora/task")
    if isinstance(task, dict):
        task = dict(task)
        if task.get("status") == "running":
            try:
                task["elapsedMs"] = max(0, round((now - datetime.fromisoformat(task["startedAt"])).total_seconds() * 1000))
            except (ValueError, TypeError, KeyError):
                pass
        meta["aurora/task"] = task
    content = compact_tool_content(result.get("content"))
    return {**rpc_response, "result": {**result, "_meta": meta, "content": content}}


async def main():
    token = os.environ.get("AURORA_MCP_TOKEN", "").strip()
    if not token and TOKEN_PATH.is_file():
        token = TOKEN_PATH.read_text(encoding="utf-8").strip()
    if not token:
        print("MCP: falta el token de servicio local; inicia Aurora primero", file=sys.stderr)
    headers = {"Authorization": f"Bearer {token}",
               "Accept": "application/json, text/event-stream",
               "Content-Type": "application/json"}
    timeout = httpx.Timeout(950.0, connect=4.0, pool=4.0, write=12.0)
    session_id = None
    session_lock = asyncio.Lock()
    active = {}
    # El host stdio puede reutilizar el mismo JSON-RPC id en operaciones que
    # siguen activas. El núcleo MCP necesita IDs internos únicos por llamada.
    wire_prefix = secrets.token_hex(8)
    wire_sequence = 0
    forwarded_ids = {}  # (id visible, AI) -> IDs internos en curso
    # Un cliente HTTP persistente mantiene keep-alive y evita crear sockets por tool.
    async with httpx.AsyncClient(timeout=timeout, trust_env=False) as client:

        async def ensure_session():
            nonlocal session_id
            if session_id:
                return session_id
            init_msg = {
                "jsonrpc": "2.0",
                "id": "stdio-auto-init",
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-11-25",
                    "capabilities": {},
                    "clientInfo": {"name": "aurora-mcp-stdio", "version": "1.0"},
                },
            }
            try:
                resp = await client.post(URL, json=init_msg, headers=headers)
                if resp.status_code == 200:
                    new_sid = resp.headers.get("mcp-session-id")
                    if new_sid:
                        session_id = new_sid
                        try:
                            await client.post(
                                URL,
                                json={"jsonrpc": "2.0", "method": "notifications/initialized"},
                                headers={**headers, "Mcp-Session-Id": session_id},
                            )
                        except Exception:
                            pass
                        return session_id
            except Exception:
                pass
            return None

        async def call(message):
            nonlocal session_id
            request_id = message.get("id")
            method = message.get("method")
            if not isinstance(message, dict):
                return error(None, -32600, "JSON-RPC object expected")
            if method != "initialize" and session_id is None:
                async with session_lock:
                    if session_id is None:
                        await ensure_session()
            req_headers = dict(headers)
            if session_id:
                req_headers["Mcp-Session-Id"] = session_id
            meta = (message.get("params") or {}).get("_meta")
            ai = meta.get("aurora/agentId") if isinstance(meta, dict) else None
            if isinstance(ai, str) and 1 <= len(ai) <= 128 and ai.isprintable():
                req_headers["X-Aurora-Agent-Id"] = ai
            try:
                response = await client.post(URL, json=message, headers=req_headers)
                # Si recibimos 404 porque la sesión expiró o Aurora se reinició, renegociar sesión y reintentar
                if response.status_code == 404 and method != "initialize":
                    async with session_lock:
                        session_id = None
                        new_sid = await ensure_session()
                    if new_sid:
                        retry_headers = dict(req_headers)
                        retry_headers["Mcp-Session-Id"] = new_sid
                        response = await client.post(URL, json=message, headers=retry_headers)
                if method == "initialize" and response.status_code == 200:
                    new_session = response.headers.get("mcp-session-id")
                    if not new_session:
                        return error(request_id, -32000,
                            "Aurora MCP HTTP server is outdated: restart Aurora to load the agentic MCP")
                    session_id = new_session
                if response.status_code == 202:
                    return None
                if response.status_code >= 400:
                    try:
                        obj = response.json()
                        if isinstance(obj, dict) and obj.get("jsonrpc") == "2.0":
                            return obj
                    except ValueError:
                        pass
                    return error(request_id, -32000,
                                 f"Aurora MCP HTTP {response.status_code}: {response.text[:300]}")
                return response.json()
            except (httpx.HTTPError, ValueError) as exc:
                return error(request_id, -32000, f"Aurora MCP unavailable: {str(exc)[:300]}")

        async def perform(message):
            nonlocal wire_sequence
            method = message.get("method")
            original_id = message.get("id")
            has_id = "id" in message
            params = message.get("params") or {}
            meta = params.get("_meta") if isinstance(params, dict) else None
            ai = meta.get("aurora/agentId") if isinstance(meta, dict) else None
            ai = ai if isinstance(ai, str) and ai else None

            if method == "notifications/cancelled":
                target = params.get("requestId")
                if target is not None:
                    visible = json.dumps(target, ensure_ascii=False)
                    matches = ([(visible, ai)] if ai else
                               [key for key in forwarded_ids if key[0] == visible])
                    ids = set().union(*(forwarded_ids.get(key, set()) for key in matches))
                    if len(ids) == 1:
                        # Una cancelación no debe detener otra IA con el mismo id.
                        translated = dict(message)
                        translated["params"] = {**params, "requestId": next(iter(ids))}
                        await call(translated)
                    elif len(ids) > 1:
                        print("MCP: cancelación ambigua ignorada; indica "
                              "params._meta['aurora/agentId']", file=sys.stderr)
                return

            if not has_id:
                await call(message)
                return

            visible = json.dumps(original_id, ensure_ascii=False)
            key = (visible, ai)
            # Cada solicitud real tiene su ID HTTP: una pestaña con dos IAs
            # puede emitir hasta el MISMO payload y ambas deben ejecutarse.
            # El cliente puede identificar su IA mediante params._meta.
            wire_sequence += 1
            wire_id = f"stdio-{wire_prefix}-{wire_sequence}"
            forwarded_ids.setdefault(key, set()).add(wire_id)
            translated = {**message, "id": wire_id}
            try:
                response = await call(translated)
                if response is not None:
                    if method == "tools/call":
                        response = stamp_stdio_reply_time(response)
                    send({**response, "id": original_id})
            finally:
                pending = forwarded_ids.get(key)
                if pending is not None:
                    pending.discard(wire_id)
                    if not pending:
                        forwarded_ids.pop(key, None)

        while True:
            line = await asyncio.to_thread(sys.stdin.buffer.readline, MAX_LINE_BYTES + 1)
            if not line:
                break
            if len(line) > MAX_LINE_BYTES:
                while line and not line.endswith(b"\n"):
                    line = await asyncio.to_thread(sys.stdin.buffer.readline, MAX_LINE_BYTES + 1)
                send(error(None, -32700, "MCP line over 4 MiB"))
                continue
            try:
                message = json.loads(line)
            except ValueError as exc:
                send(error(None, -32700, str(exc)))
                continue
            if not isinstance(message, dict):
                send(error(None, -32600, "One JSON-RPC request per line; batch is not MCP"))
                continue
            # La inicialización debe terminar ANTES de admitir otras llamadas.
            if message.get("method") == "initialize":
                response = await call(message)
                if response is not None:
                    send(response)
                continue
            if len(active) >= MAX_PENDING and message.get("method") not in (
                    "notifications/cancelled", "ping"):
                if "id" in message:
                    send(error(message["id"], -32002, "MCP transport overloaded"))
                continue
            task = asyncio.create_task(perform(message))
            active[task] = message.get("id")
            task.add_done_callback(active.pop)

        # El cliente se desconectó. DELETE cancela herramientas del agente,
        # pero no afecta a sesiones o agentes vecinos.
        if session_id:
            try:
                await asyncio.wait_for(client.delete(URL, headers={
                    **headers, "Mcp-Session-Id": session_id}), timeout=5)
            except (httpx.HTTPError, asyncio.TimeoutError):
                pass
        for task in active:
            task.cancel()
        if active:
            await asyncio.gather(*active, return_exceptions=True)


if __name__ == "__main__":
    asyncio.run(main())

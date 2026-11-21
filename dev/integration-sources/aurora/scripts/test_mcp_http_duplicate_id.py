"""End-to-end MCP over HTTP: reused JSON-RPC request ids.

Uses a separate local test server and safe read-only tools. The live Aurora
service on 7779, the Vesper service and user sessions are not touched.
"""
import asyncio
import os
from pathlib import Path
import socket
import subprocess
import sys

import httpx

ROOT = Path(__file__).resolve().parents[1]
TOKEN = (ROOT / ".aurora-state/config/service-token.txt").read_text().strip()

async def main():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    server = subprocess.Popen([
        sys.executable, "-m", "uvicorn", "scripts.mcp_test_app:app",
        "--host", "127.0.0.1", "--port", str(port), "--log-level", "error"
    ], cwd=ROOT, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL)
    try:
        headers = {
            "Authorization": "Bearer " + TOKEN,
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        }
        async with httpx.AsyncClient(timeout=35, trust_env=False, headers=headers) as client:
            for _ in range(100):
                try:
                    response = await client.get(base + "/mcp/status", timeout=.5)
                    if response.status_code == 200:
                        break
                except (httpx.HTTPError, TimeoutError):
                    pass
                await asyncio.sleep(.2)
            else:
                raise AssertionError("Isolated HTTP MCP did not start")

            async def initialize():
                response = await client.post(base + "/mcp", json={
                    "jsonrpc": "2.0", "id": "init", "method": "initialize",
                    "params": {"protocolVersion": "2025-11-25",
                               "capabilities": {}, "clientInfo": {"name": "qa", "version": "1"}}
                })
                response.raise_for_status()
                sid = response.headers.get("mcp-session-id")
                assert sid, response.text
                return {"Mcp-Session-Id": sid}

            session = await initialize()
            async def read(ident, path, session_id=session, agent=None):
                scoped_headers = {**session_id, **({"X-Aurora-Agent-Id": agent} if agent else {})}
                return await client.post(base + "/mcp", headers=scoped_headers, json={
                    "jsonrpc": "2.0", "id": ident, "method": "tools/call",
                    "params": {"name": "read", "arguments": {"path": path}}
                })

            paths = ["config/mcp.toml", "src/mcp/protocol.py", "src/mcp/router.py"]
            replies = await asyncio.gather(*(read(99, path) for path in paths))
            for reply in replies:
                assert reply.status_code == 200, (reply.status_code, reply.text)
                result = reply.json()
                assert result["id"] == 99 and "result" in result and not result["result"].get("isError"), result
            print("HTTP_SAME_ID_DIFFERENT_CALLS_PASS", len(replies))

            before = (await client.get(base + "/mcp/status")).json()["scheduler"]["completed"]
            replies = await asyncio.gather(
                read(100, "src/mcp/protocol.py"),
                read(100, "src/mcp/protocol.py"),
            )
            for reply in replies:
                result = reply.json()
                assert result["id"] == 100 and "result" in result and not result["result"].get("isError"), result
            after = (await client.get(base + "/mcp/status")).json()["scheduler"]["completed"]
            assert after == before + 2, (before, after)
            print("HTTP_TWO_IA_SAME_URL_ID_AND_PAYLOAD_INDEPENDENT_PASS", after - before)

            # Si el cliente aporta identidad de IA estable, solo un reenvío
            # idéntico de ESA misma IA es idempotente; otra IA ejecuta aparte.
            before = (await client.get(base + "/mcp/status")).json()["scheduler"]["completed"]
            replies = await asyncio.gather(
                read(200, "src/mcp/protocol.py", agent="IA-A"),
                read(200, "src/mcp/protocol.py", agent="IA-B"),
            )
            assert all("result" in r.json() for r in replies), replies
            after = (await client.get(base + "/mcp/status")).json()["scheduler"]["completed"]
            assert after == before + 2, (before, after)
            print("HTTP_EXPLICIT_PER_AI_SCOPES_PASS", after - before)

            before = after
            replies = await asyncio.gather(
                read(201, "src/mcp/protocol.py", agent="IA-A"),
                read(201, "src/mcp/protocol.py", agent="IA-A"),
            )
            assert all("result" in r.json() for r in replies), replies
            after = (await client.get(base + "/mcp/status")).json()["scheduler"]["completed"]
            assert after == before + 1, (before, after)
            print("HTTP_SAME_AI_EXACT_RETRY_DEDUP_PASS", after - before)

            inventory = await client.post(base + "/mcp", headers=session,
                json={"jsonrpc": "2.0", "id": 800, "method": "tools/list"})
            assert inventory.status_code == 200
            names = {t["name"] for t in inventory.json()["result"]["tools"]}
            banned = {"aurora.debug.consent", "aurora.debug.console",
                      "aurora.debug.network", "aurora.debug.eval",
                      "aurora.process.status", "aurora.process.output",
                      "aurora.process.kill", "aurora.services.health"}
            assert not banned.intersection(names), banned.intersection(names)
            print("HTTP_HIDDEN_EIGHT_TOOLS_PASS", len(names), "public tools")
            denied = await client.post(base + "/mcp", headers=session, json={
                "jsonrpc": "2.0", "id": 801, "method": "tools/call",
                "params": {"name": "aurora.services.health", "arguments": {}}})
            assert denied.json().get("error", {}).get("code") == -32602, denied.json()
            print("HTTP_HIDDEN_TOOLS_NOT_CALLABLE_PASS")

            another = await initialize()
            replies = await asyncio.gather(
                read(7, "src/mcp/protocol.py", session),
                read(7, "src/mcp/router.py", another),
            )
            assert all("result" in r.json() and r.json()["id"] == 7 for r in replies), replies
            print("HTTP_CROSS_SESSION_ISOLATION_PASS")
    finally:
        server.terminate()
        try:
            server.wait(timeout=8)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=4)

if __name__ == "__main__":
    asyncio.run(main())

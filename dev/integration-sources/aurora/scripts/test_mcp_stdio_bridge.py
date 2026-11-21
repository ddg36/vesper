"""Prueba de integración real: dos clientes stdio -> un núcleo MCP central."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
PY = sys.executable
URL = "http://127.0.0.1:7789"
TOKEN = (ROOT / ".aurora-state/config/service-token.txt").read_text().strip()
env = dict(os.environ, AURORA_MCP_URL=URL + "/mcp")


def send(p, data):
    p.stdin.write(json.dumps(data) + "\n")
    p.stdin.flush()


def receive(p):
    raw = p.stdout.readline().strip()
    assert raw, f"Bridge exited unexpectedly: {p.poll()}"
    return json.loads(raw)


def init(p, ident):
    send(p, {"jsonrpc": "2.0", "id": ident, "method": "initialize",
            "params": {"protocolVersion": "2025-11-25", "capabilities": {},
                       "clientInfo": {"name": f"agent-{ident}", "version": "1"}}})
    response = receive(p)
    assert response.get("result", {}).get("protocolVersion") == "2025-11-25", response


def tool(p, ident, path, ai=None):
    params = {"name": "read", "arguments": {"path": path}}
    if ai:
        params["_meta"] = {"aurora/agentId": ai}
    send(p, {"jsonrpc": "2.0", "id": ident, "method": "tools/call",
             "params": params})


def run():
    server = subprocess.Popen([PY, "-m", "uvicorn", "scripts.mcp_test_app:app",
                               "--host", "127.0.0.1", "--port", "7789",
                               "--log-level", "warning"], cwd=ROOT,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    clients = []
    try:
        for i in range(80):
            try:
                request = urllib.request.Request(URL + "/mcp/status",
                        headers={"Authorization": "Bearer " + TOKEN})
                with urllib.request.urlopen(request, timeout=.5) as r:
                    if r.status == 200: break
            except Exception:
                time.sleep(.2)
        else: raise AssertionError("MCP test server not ready")
        for n in range(2):
            p = subprocess.Popen([PY, "scripts/aurora_mcp_stdio.py"], cwd=ROOT, env=env,
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, encoding="utf8", bufsize=1)
            clients.append(p)
            init(p, 100+n)
        began = time.monotonic()
        for idx,p in enumerate(clients):
            for n in range(3):
                tool(p, idx*10+n+1, ["config/mcp.toml", "src/mcp/protocol.py",
                                    "src/mcp/router.py"][n])
        for idx,p in enumerate(clients):
            ids = [receive(p) for _ in range(3)]
            assert all("result" in x and not x["result"].get("isError") for x in ids), ids
        # Reproduce el fallo reportado: el host reutiliza un mismo id JSON-RPC
        # para herramientas simultáneas de distinta clase y argumentos.
        for p in clients:
            for path in ["config/mcp.toml", "src/mcp/protocol.py",
                         "src/mcp/router.py"]:
                tool(p, 1, path)
        for p in clients:
            replies = [receive(p) for _ in range(3)]
            assert all(x.get("id") == 1 and "result" in x and
                       not x["result"].get("isError") for x in replies), replies
        # Dos IAs pueden pedir la misma lectura incluso con el mismo id:
        # sin identidad de IA, cada consulta sigue siendo independiente.
        for p in clients:
            tool(p, 77, "src/mcp/protocol.py")
            tool(p, 77, "src/mcp/protocol.py")
        for p in clients:
            replies = [receive(p) for _ in range(2)]
            assert all(x.get("id") == 77 and "result" in x and
                       not x["result"].get("isError") for x in replies), replies
        # Dos IAs distintas en el MISMO proceso stdio y sesión MCP,
        # mismo id y argumentos; sus consultas deben ejecutarse por separado.
        for p in clients:
            tool(p, 88, "src/mcp/protocol.py", ai="IA-A")
            tool(p, 88, "src/mcp/protocol.py", ai="IA-B")
        for p in clients:
            replies = [receive(p) for _ in range(2)]
            assert all(x.get("id") == 88 and "result" in x and
                       not x["result"].get("isError") for x in replies), replies
        elapsed = round(time.monotonic()-began, 3)
        req = urllib.request.Request(URL + "/mcp/status",
            headers={"Authorization": "Bearer " + TOKEN})
        with urllib.request.urlopen(req,timeout=5) as r:
            state=json.load(r)
        assert state["scheduler"]["completed"] == 20, state["scheduler"]
        print("BRIDGE_TWO_STDIO_PROCESSES_FOUR_IA_SAME_IDS_OK",elapsed,"s")
        print("CENTRAL_SCHEDULER",json.dumps(state.get("scheduler")), "SESSIONS",state.get("sessions"))
    finally:
        for p in clients:
            p.stdin.close()
            try: p.wait(timeout=5)
            except subprocess.TimeoutExpired: p.kill()
        server.terminate()
        try:server.wait(timeout=5)
        except subprocess.TimeoutExpired:server.kill()


if __name__=="__main__":
    run()

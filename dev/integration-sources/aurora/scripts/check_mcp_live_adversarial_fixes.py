"""Read-only smoke test of adversarial fixes against running Aurora MCP."""
from pathlib import Path
import httpx

ROOT = Path(__file__).resolve().parents[1]
token = (ROOT / ".aurora-state/config/service-token.txt").read_text().strip()
headers = {"Authorization": "Bearer " + token,
           "Accept": "application/json, text/event-stream"}
with httpx.Client(base_url="http://127.0.0.1:7779", headers=headers,
                  timeout=10, trust_env=False) as client:
    init = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1,
        "method": "initialize", "params":{"protocolVersion":"2025-11-25",
        "capabilities":{}, "clientInfo":{"name":"adversarial-smoke","version":"1"}}})
    assert init.status_code == 200, init.status_code
    session = {"Mcp-Session-Id": init.headers["mcp-session-id"]}
    responses = []
    for i, params in enumerate((
       {"name": "badtool" * 300, "arguments": {}},
       {"name": "read", "arguments": []},
       {"name": "read", "arguments": False},
    ), 2):
        r = client.post("/mcp", headers=session,
                        json={"jsonrpc":"2.0","id":i,"method":"tools/call","params":params})
        body = r.json()
        code = body.get("error", {}).get("code")
        size = len(body.get("error", {}).get("message", ""))
        assert r.status_code == 200 and code == -32602 and size < 256, (code, size)
        responses.append((code, size))
    print("LIVE_ADVERSARIAL_INVALID_CALLS_REJECTED", responses)
    oversized = client.post("/mcp", headers=session, json={"jsonrpc":"2.0",
        "id":"R"*1048576,"method":"unsupported-synthetic-method"})
    invalid_id = oversized.json()
    assert oversized.status_code == 200
    assert invalid_id.get("error", {}).get("code") == -32600
    assert invalid_id.get("id") is None and len(oversized.content) < 512
    malformed = client.post("/mcp", headers=session, json={"jsonrpc":"2.0",
        "id":10,"method":"ping","params":[]})
    print("LIVE_MALFORMED_PARAMS_DEBUG", malformed.status_code,
          malformed.json().get("error"), flush=True)
    assert malformed.json().get("error", {}).get("code") == -32602
    print("LIVE_OVERSIZED_RPC_ID_AND_MALFORMED_PARAMS_PASS", len(oversized.content))
    assert client.delete("/mcp", headers=session).status_code == 204
print("LIVE_MCP_ADVERSARIAL_SMOKE_PASS")

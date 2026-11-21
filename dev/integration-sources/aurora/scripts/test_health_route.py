import sys
sys.path.insert(0, 'src')
import main
from litestar.testing import TestClient

client = TestClient(app=main.app)
resp = client.get('/health')
print("Status code:", resp.status_code)
print("Response text:", resp.text)

resp_mcp = client.post('/mcp', json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}})
print("MCP status code:", resp_mcp.status_code)
print("MCP text:", resp_mcp.text[:200])

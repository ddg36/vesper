import sys, asyncio
sys.path.insert(0, 'src')
import tools.router
import mcp.protocol

res = asyncio.run(mcp.protocol.handle_rpc({'method': 'tools/list', 'id': 1, 'jsonrpc': '2.0'}, 1))
tools = res['result']['tools']
print("Total MCP tools from handle_rpc:", len(tools))
vesper_in_mcp = [t['name'] for t in tools if 'vesper' in t['name']]
print("Vesper tools in MCP:", vesper_in_mcp)

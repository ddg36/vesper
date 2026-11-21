import asyncio,sys,time
sys.path.insert(0,'src')
from mcp.protocol import handle_rpc
from pi_tools import shutdown
async def timed(label,request):
 t=time.perf_counter()
 response=await handle_rpc(request)
 dt=(time.perf_counter()-t)*1000
 out=response.get('result') or {}
 print(label,round(dt,2),'ms', 'tools='+str(len(out.get('tools',[]))) if isinstance(out,dict) and 'tools' in out else 'error='+str(response.get('error')),flush=True)
 return response
async def main():
 for n in range(5):
  await timed('list'+str(n),{'jsonrpc':'2.0','id':n,'method':'tools/list'})
 for n in range(5):
  await timed('unknown'+str(n),{'jsonrpc':'2.0','id':n+10,'method':'tools/call','params':{'name':'not_a_real_tool','arguments':{}}})
 await shutdown()
asyncio.run(main())

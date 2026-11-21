import asyncio,json,os,sys,time
async def main():
 p=await asyncio.create_subprocess_exec(sys.executable,'scripts/aurora_mcp_stdio.py',stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE,cwd=os.getcwd())
 start=time.monotonic()
 def send(msg):
  p.stdin.write((json.dumps(msg)+'\n').encode())
 await asyncio.sleep(.2)
 send({'jsonrpc':'2.0','id':1,'method':'initialize','params':{}})
 await p.stdin.drain()
 try:
  first=json.loads(await asyncio.wait_for(p.stdout.readline(),timeout=18))
  print('initialize',round(time.monotonic()-start,3),'s',first.get('result',{}).get('serverInfo'),flush=True)
  t=time.monotonic()
  send({'jsonrpc':'2.0','id':2,'method':'tools/call','params':{'name':'bash','arguments':{'command':'sleep 3','timeout':8}}})
  await p.stdin.drain()
  await asyncio.sleep(.25)
  send({'jsonrpc':'2.0','id':3,'method':'ping','params':{}})
  await p.stdin.drain()
  for i in range(2):
   raw=await asyncio.wait_for(p.stdout.readline(),timeout=20)
   data=json.loads(raw)
   print('reply',data.get('id'),round(time.monotonic()-t,3),'s', 'error' if data.get('error') else 'ok',flush=True)
 except Exception as e:
  print('FAIL',repr(e),flush=True)
 finally:
  p.terminate()
  try: await asyncio.wait_for(p.wait(),4)
  except asyncio.TimeoutError: p.kill();await p.wait()
asyncio.run(main())

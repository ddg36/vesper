import asyncio, json, sys
from unittest.mock import patch
sys.path.insert(0,'src')
from mcp import protocol

def call(i,name,args=None):
 return {'jsonrpc':'2.0','id':i,'method':'tools/call','params':{'name':name,'arguments':args or {}}}
async def main():
 owner='verify-exception-20261105'
 async def broken(*a,**k):raise RuntimeError('CONTROLLED')
 with patch('pi_tools.execute',side_effect=broken):
  r=await protocol.handle_rpc(call(1,'read',{'path':'unused'}),client_id=owner)
 f=await protocol.handle_rpc(call(2,'aurora.task.finish'),client_id=owner)
 report=json.loads(f['result']['content'][0]['text'])
 print('EXCEPTION',r['error']['code'],'REPORT',report['toolCalls'],report['completedCalls'],report['failedCalls'],report['tools'][0]['status'])
 assert r['error']['code']==-32000 and report['completedCalls']==1 and report['failedCalls']==1
 owner='verify-race-20261105';started=asyncio.Event();release=asyncio.Event()
 async def slow(*a,**k):
  started.set();await release.wait();return {'output':'LATE_REAL_RESULT','is_error':False}
 with patch('pi_tools.execute',side_effect=slow):
  pending=asyncio.create_task(protocol.handle_rpc(call(3,'read',{'path':'unused'}),client_id=owner))
  await asyncio.wait_for(started.wait(),4)
  early=await protocol.handle_rpc(call(4,'aurora.task.finish'),client_id=owner)
  print('EARLY_FINISH',early.get('error'))
  assert early.get('error',{}).get('code')==-32602
  release.set();done=await asyncio.wait_for(pending,4)
  assert done['result']['content'][0]['text']=='LATE_REAL_RESULT'
  final=await protocol.handle_rpc(call(5,'aurora.task.finish'),client_id=owner)
  final_report=json.loads(final['result']['content'][0]['text'])
  print('FINAL',final_report['status'],final_report['completedCalls'],final_report['failedCalls'])
  assert final_report['status']=='finished' and final_report['completedCalls']==1
 print('BOTH_REPRODUCTIONS_NOW_PASS')
asyncio.run(main())

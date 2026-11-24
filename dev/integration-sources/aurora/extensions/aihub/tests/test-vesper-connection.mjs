// Executes the actual websocket bridge with browser APIs mocked at their boundary.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const tabs = [
  {id:1,url:'https://example.com/a',title:'A',windowId:1,groupId:-1,active:true},
  {id:2,url:'https://example.org/b',title:'B',windowId:2,groupId:-1},
  {id:3,url:'https://example.com/agent',title:'Agent',windowId:1,groupId:9},
  {id:4,url:'chrome://settings/',title:'Internal',windowId:1,groupId:-1},
  {id:5,url:'https://blocked.test/',title:'Blocked',windowId:1,groupId:-1},
  {id:6,url:'https://example.org/ungrouped-agent',title:'Other agent',windowId:1,groupId:-1}
];
const store = {vesperUnifiedSessionToken:'test-only'};
const session = {'aurora:llm_workspace_groups_v1': {other:{tabIds:[6]}}};
const clone = x => JSON.parse(JSON.stringify(x));
const get = (s, k) => Object.fromEntries((Array.isArray(k)?k:[k]).filter(x=>Object.hasOwn(s,x)).map(x=>[x,clone(s[x])]));
const listeners = [];
const sockets = [];
class Socket {
  static OPEN = 1;
  constructor() { this.readyState=1; this.messages=[]; sockets.push(this); }
  send(value) { this.messages.push(JSON.parse(value)); }
  close() { this.readyState=3; }
}
const event = () => ({addListener(){}});
const chrome = {
  storage:{
    local:{get:async k=>get(store,k),set:async x=>Object.assign(store,x),remove:async keys=>{for(const k of [].concat(keys))delete store[k]}},
    session:{get:async k=>get(session,k),set:async x=>Object.assign(session,x)}
  },
  tabs:{query:async query=>clone(tabs.filter(t=>query.groupId == null || t.groupId===query.groupId)),get:async id=>clone(tabs.find(t=>t.id===id)),group(){}},
  tabGroups:{query:async query=>[{id:9,title:'🤖 vesper-agent'}].filter(g=>!query.title || g.title===query.title)},
  debugger:{getTargets:async()=>tabs.map(t=>({id:String(t.id),tabId:t.id,type:'page',url:t.url})),attach:async()=>{},detach:async()=>{},sendCommand:async()=>({ok:true})},
  permissions:{contains:async ({origins})=>!origins[0].includes('blocked.test')},
  runtime:{id:'test-extension',getURL:path=>'chrome-extension://test-extension/'+path,onInstalled:event(),onStartup:event(),onMessage:{addListener:f=>listeners.push(f)}},
  alarms:{create(){},onAlarm:event()}
};
const owner = 'vesper-reader';
const ctx = vm.createContext({chrome,console,URL,WebSocket:Socket,setTimeout,clearTimeout,AbortSignal,fetch,
  _vesperWsBase:async()=> 'ws://127.0.0.1:7785',
  AuroraPageAgent:{snapshot:async id=>({id}),capturar:async id=>({id})},
  handleServerCmd:async ({cmd,params},reply)=>{
    if(cmd==='workspace_tabs') reply('',true,{owner:params.owner,tabs:[]});
    else if(cmd==='page_act' && params.ref==='protected') {
      if(params.aprobado===true) reply('',true,{ok:true,hecho:'clic'});
      else reply('',false,{ok:false,riesgoso:true},'Protected control');
    }
    else if(cmd==='page_click_xy') reply('',false,{bajo:{riesgoso:true}},'Protected coordinates');
    else reply('',false,null,'Unexpected dispatch');
  }
});
vm.runInContext(source('background/llm-workspace.js'),ctx);
vm.runInContext(source('background/vesper-bridge.js'),ctx);
await new Promise(resolve=>setImmediate(resolve));
assert.equal(sockets.length,1);
const ws=sockets[0];
ws.onopen();
assert.equal(ws.messages[0].type,'EXT_HELLO');
await ws.onmessage({data:JSON.stringify({type:'EXT_ACK'})});
let seq=0;
const call=async (cmd,params={})=>{
  const id=String(++seq);
  await ws.onmessage({data:JSON.stringify({type:'EXT_CMD',id,cmd,params})});
  return ws.messages.find(x=>x.type==='EXT_RESULT'&&x.id===id);
};
const status = async (url='popup.html')=>new Promise(resolve=>{
  const handled=listeners[0]({type:'vesper-status'},{id:chrome.runtime.id,url:chrome.runtime.getURL(url)},resolve);
  if(!handled) resolve(false);
});
const ids = response => response.data.map(t=>t.id);
// Pairing defaults to observation, not action grants.
assert.deepEqual(ids(await call('tabs_list_allowed')),[1,2]);
assert.deepEqual(JSON.parse(JSON.stringify((await call('tabs_access_status')).data)),
  {webTabs:3,authorizedTabs:2,sharing:'all'});
assert.equal((await status()).authorizedTabs,2);
assert.equal((await status()).webTabs,3);
assert.equal((await call('fill_form_commit',{tab_id:1})).ok,false);
store.vesperUnifiedReadAllTabs=false;
assert.deepEqual(ids(await call('tabs_list_allowed')),[]);
assert.deepEqual(JSON.parse(JSON.stringify((await call('tabs_access_status')).data)),
  {webTabs:3,authorizedTabs:0,sharing:'none'});
store.vesperUnifiedAllowedOrigins=['https://example.com'];
assert.deepEqual(ids(await call('tabs_list_allowed')),[1]);
assert.deepEqual(JSON.parse(JSON.stringify((await call('tabs_access_status')).data)),
  {webTabs:3,authorizedTabs:1,sharing:'sites'});
store.vesperUnifiedReadAllTabs=true;
assert.deepEqual(ids(await call('tabs_list_allowed')),[1,2]);
assert.deepEqual(JSON.parse(JSON.stringify((await call('tabs_access_status')).data)),
  {webTabs:3,authorizedTabs:2,sharing:'all'});
const state=await status();
assert.equal(state.connected,true);
assert.equal(state.authorizedTabs,2);
assert.equal(state.webTabs,3);
assert.equal(await status('content-script.js'),false);
assert.equal((await call('capture_page_context',{tab_id:3})).ok,false);
assert.equal((await call('capture_page_context',{tab_id:6})).ok,false);
assert.equal((await call('capture_page_context',{tab_id:5})).ok,false);
store.vesperUnifiedReadAllTabs=false;
store.vesperUnifiedAllowedOrigins=[];
assert.deepEqual(ids(await call('tabs_list_allowed')),[]);
const listShared = async()=> (await call('workspace_tabs',{owner})).data.tabs.map(t=>t.tabId);
assert.deepEqual(Array.from(await listShared()),[]);
assert.equal((await call('page_snapshot',{owner,tab_id:1})).ok,false);
store.vesperUnifiedAllowedOrigins=['https://example.com'];
assert.deepEqual(Array.from(await listShared()),[1]);
assert.equal((await call('page_snapshot',{owner,tab_id:1})).data.id,1);
assert.equal((await call('page_screenshot',{owner,tab_id:1})).data.id,1);
assert.equal((await call('page_act',{owner,tab_id:1})).ok,false);
assert.equal((await call('workspace_close',{owner,tab_id:1})).ok,false);
assert.deepEqual(Array.from((await call('vesper_cdp_targets',{owner})).data,t=>t.tabId),[1]);
assert.equal((await call('vesper_cdp_call',{owner,target_id:'1',method:'DOM.getDocument'})).ok,true);
assert.equal((await call('vesper_cdp_call',{owner,target_id:'1',method:'Runtime.evaluate'})).ok,false);
delete store.vesperUnifiedReadAllTabs;
assert.deepEqual(Array.from(await listShared()),[1,2]);
assert.equal((await call('fill_form_commit',{tab_id:2})).ok,false);
for(const tab_id of [3,4,5,6]) {
  assert.equal((await call('page_screenshot',{owner,tab_id})).ok,false);
}
store.vesperUnifiedReadAllTabs=false;
store.vesperUnifiedAllowedOrigins=[];
assert.equal((await call('page_screenshot',{owner,tab_id:1})).ok,false);
assert.equal((await call('vesper_cdp_call',{owner,target_id:'1',method:'DOM.getDocument'})).ok,false);
// A real workspace refusal must survive the WebSocket boundary. Only the
// backend can decide whether it has approval to send a confirmed action.
session['aurora:llm_workspace_groups_v1'][owner]={tabIds:[3]};
const protectedClick=await call('page_act',{owner,tab_id:3,ref:'protected',aprobado:false});
assert.equal(protectedClick.ok,false);
assert.equal(protectedClick.error,'Protected control');
assert.equal(protectedClick.data.riesgoso,true);
const coordinates=await call('page_click_xy',{owner,tab_id:3,x:20,y:20});
assert.equal(coordinates.ok,false);
assert.equal(coordinates.data.bajo.riesgoso,true);
const ordinaryFailure=await call('page_act',{owner,tab_id:3,ref:'stale'});
assert.equal(ordinaryFailure.ok,false);
assert.equal(ordinaryFailure.data,null);
assert.equal((await call('page_act',{owner,tab_id:3,ref:'protected',aprobado:true})).ok,true);
console.log('VESPER_CONNECTION_OK: explicit scope, shared observation, real command dispatch, denied host, isolated workspaces, revocation, sender guard');

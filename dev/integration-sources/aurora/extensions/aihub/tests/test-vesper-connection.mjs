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
  tabs:{query:async ()=>clone(tabs),get:async id=>clone(tabs.find(t=>t.id===id)),group(){}},
  tabGroups:{query:async()=>[{id:9,title:'🤖 vesper-agent'}]},
  permissions:{contains:async ({origins})=>!origins[0].includes('blocked.test')},
  runtime:{id:'test-extension',getURL:path=>'chrome-extension://test-extension/'+path,onInstalled:event(),onStartup:event(),onMessage:{addListener:f=>listeners.push(f)}},
  alarms:{create(){},onAlarm:event()}
};
const ctx = vm.createContext({chrome,console,URL,WebSocket:Socket,setTimeout,clearTimeout,AbortSignal,fetch});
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
assert.deepEqual(ids(await call('tabs_list_allowed')),[]);
assert.deepEqual(JSON.parse(JSON.stringify((await call('tabs_access_status')).data)),
  {webTabs:3,authorizedTabs:0,sharing:'none'});
assert.equal((await status()).authorizedTabs,0);
assert.equal((await status()).webTabs,3);
store.vesperUnifiedAllowedOrigins=['https://example.com'];
assert.deepEqual(ids(await call('tabs_list_allowed')),[1]);
assert.deepEqual(JSON.parse(JSON.stringify((await call('tabs_access_status')).data)),
  {webTabs:3,authorizedTabs:1,sharing:'sites'});
store.vesperUnifiedAllWebTabs=true;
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
store.vesperUnifiedAllWebTabs=false;
store.vesperUnifiedAllowedOrigins=[];
assert.deepEqual(ids(await call('tabs_list_allowed')),[]);
console.log('VESPER_CONNECTION_OK: explicit scope, real command dispatch, denied host, isolated workspaces, revocation, sender guard');

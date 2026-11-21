// Inspect the already open, real Vesper Files tab. Never create a tab.
import fs from 'node:fs/promises';
const tabs=await fetch('http://127.0.0.1:9222/json/list').then(r=>r.json());
const tab=tabs.find(x=>x.type==='page' && x.url.startsWith('http://127.0.0.1:1420/#files'));
if(!tab)throw Error('Vesper real Files tab not found');
const ws=new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
let index=0;
const pending=new Map();
ws.addEventListener('message',e=>{
 const m=JSON.parse(e.data.toString());
 if(m.id && pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result)}
});
const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++index;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
await send('Page.enable');await send('Runtime.enable');
const evalJs=async expression=>{
 const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
 if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
 return r.result?.value;
};
const result=await evalJs(`(async()=>{
 const roots=await fetch('/api/files/roots',{credentials:'include'}).then(async r=>({status:r.status,contentType:r.headers.get('content-type'),body:(await r.text()).slice(0,200)})).catch(e=>({error:String(e)}));
 const auth=await fetch('/api/auth/me',{credentials:'include'}).then(async r=>({status:r.status,contentType:r.headers.get('content-type')})).catch(e=>({error:String(e)}));
 const ui=document.querySelector('.vesper-files');
 return {
  href:location.href,title:document.title,hasFilesView:!!ui,
  fileViewText:ui?.innerText.slice(0,900),filesEntries:document.querySelectorAll('.vesper-files-entry').length,
  roots,auth, main:document.querySelector('main')?.innerText.slice(0,250),
  navbar:document.querySelector('nav')?.innerText.slice(0,130),
 }
})()`);
const png=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
const dest=process.env.TEMP+'/vesper-files-real-'+(process.argv[2]||'before')+'.png';
await fs.writeFile(dest,Buffer.from(png.data,'base64'));
ws.close();console.log(JSON.stringify({result,screenshot:dest,tabId:tab.id},null,2));

// Verify the iframe's origin-bound RPC without launching a real browser session.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const result = await build({ entryPoints:[resolve(root, 'app/ui/src/browser/extension-bridge.ts')],
  bundle:true, write:false, platform:'browser', format:'iife', globalName:'VesperBridgeTest', logLevel:'silent' });
const handlers = new Map(), sent=[];
const parent={postMessage:(message,target)=>sent.push({message,target})};
const window={parent,addEventListener:(type,fn)=>handlers.set(type,fn)};
const context={window,console,Blob,Uint8Array,setTimeout,clearTimeout};
vm.runInNewContext(result.outputFiles[0].text,context);
const bridge=context.VesperBridgeTest;
assert.equal(sent[0].message.kind,'ready');
assert.equal(sent[0].target,'*'); // No secrets: discovery only.
const origin='chrome-extension://'+'a'.repeat(32);
const receive=(source,from,data)=>handlers.get('message')({source,origin:from,data});
receive(parent,'https://malicious.example',{channel:'vesper-browser-v1',kind:'init'});
receive(parent,origin,{channel:'vesper-browser-v1',kind:'init'});
const requested=bridge.extensionRequest('bold.get');
await new Promise(resolve=>setImmediate(resolve));
const outbound=sent.at(-1);
assert.equal(outbound.message.kind,'request');
assert.equal(outbound.target,origin);
assert.equal(outbound.message.action,'bold.get');
const id=outbound.message.id;
receive(parent,'https://malicious.example',{channel:'vesper-browser-v1',kind:'reply',id,ok:true,data:{enabled:false}});
receive({},origin,{channel:'vesper-browser-v1',kind:'reply',id,ok:true,data:{enabled:false}});
receive(parent,origin,{channel:'vesper-browser-v1',kind:'reply',id,ok:true,data:{enabled:true}});
assert.equal((await requested).enabled,true);
assert.ok(sent.every(row => !JSON.stringify(row.message).includes('Bearer ')));
console.log('VESPER_LIVE_BROWSER_CHILD_BRIDGE_OK');

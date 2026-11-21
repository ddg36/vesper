import assert from 'node:assert/strict';
import fs from 'node:fs';
const s=fs.readFileSync('extensions/aihub/content-scripts/relay/relay-context.js','utf8');
for (const token of ['MutationObserver','setInterval(','setTimeout(','querySelector(','isGenerating','getAssistant']) assert.equal(s.includes(token),false,token);
assert.match(s,/__auroraRelaySurfaceContext/);
assert.match(s,/AURORA_RELAY_BIND/);
assert.match(s,/AURORA_ENDPOINT_HEARTBEAT_IDENTITY_REQUEST/);
assert.match(s,/passive:\s*true/);
assert.match(s,/AURORA_RELAY_REFLOW[\s\S]*dispatchEvent\(new Event\('resize'\)\)/,
  'reflow debe re-componer la capa del OOPIF con un resize, sin timers');
const bridge=fs.readFileSync('extensions/aihub/aurora-bridge.js','utf8');
assert.match(bridge,/__auroraActivityHidden[\s\S]*AURORA_RELAY_REFLOW/,
  'el bridge debe emitir el reflow sólo en el flanco oculto -> visible del pane');
console.log('RELAY_CONTEXT_PASSIVE_OK');

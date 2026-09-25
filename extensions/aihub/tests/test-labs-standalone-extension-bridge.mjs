import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('extensions/aihub/content-scripts/lab-preview-host.js', 'utf8');

assert.match(src, /VESPER_GET_ROUTING_CONTEXT/, 'standalone Labs must resolve browser\/window routing identity');
assert.match(src, /type: 'VESPER_EXT_HELLO'/, 'standalone Labs must publish extension context to Vesper UI');
assert.match(src, /type === 'VESPER_EXT_ACK'/, 'standalone handshake must stop after Vesper ACK');
assert.match(src, /type === 'VESPER_BG_REQUEST'/, 'standalone Labs must receive UI bgRequest messages');
assert.match(src, /chrome\.runtime\.sendMessage\(\{ \.\.\.payload, __vesperContext: context \}/, 'bgRequest must be forwarded with routing context');
assert.match(src, /type: 'VESPER_BG_RESPONSE'/, 'standalone Labs must return background responses to Vesper UI');
console.log('LABS_STANDALONE_EXTENSION_BRIDGE_OK');

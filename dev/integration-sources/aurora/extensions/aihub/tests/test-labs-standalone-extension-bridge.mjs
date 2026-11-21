import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('extensions/aihub/content-scripts/lab-preview-host.js', 'utf8');

assert.match(src, /AURORA_GET_ROUTING_CONTEXT/, 'standalone Labs must resolve browser\/window routing identity');
assert.match(src, /type: 'AURORA_EXT_HELLO'/, 'standalone Labs must publish extension context to Aurora UI');
assert.match(src, /type === 'AURORA_EXT_ACK'/, 'standalone handshake must stop after Aurora ACK');
assert.match(src, /type === 'AURORA_BG_REQUEST'/, 'standalone Labs must receive UI bgRequest messages');
assert.match(src, /chrome\.runtime\.sendMessage\(\{ \.\.\.payload, __auroraContext: context \}/, 'bgRequest must be forwarded with routing context');
assert.match(src, /type: 'AURORA_BG_RESPONSE'/, 'standalone Labs must return background responses to Aurora UI');
console.log('LABS_STANDALONE_EXTENSION_BRIDGE_OK');

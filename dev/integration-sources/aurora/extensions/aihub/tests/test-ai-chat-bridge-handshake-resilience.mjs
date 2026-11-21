import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const bridge = await fs.readFile(path.join(root, 'extensions/aihub/aurora-bridge.js'), 'utf8');
const app = await fs.readFile(path.join(root, 'extensions/aihub/app.js'), 'utf8');

assert.match(bridge, /let AURORA_URL = normalizeAuroraServerUrl\(serverUrl\)/);
assert.match(bridge, /function safeFramePostMessage/);
assert.match(bridge, /HELLO_MAX_ATTEMPTS/);
assert.match(bridge, /function setServerUrl\(nextUrl\)/);
assert.match(bridge, /return \{ startHelloLoop, stopHelloLoop, setServerUrl \}/);
assert.doesNotMatch(bridge, /setInterval\(sendHello\s*,/);
const hello = bridge.slice(bridge.indexOf('function sendHello()'), bridge.indexOf('function startHelloLoop()'));
assert.doesNotMatch(hello, /token\s*:/, 'HELLO must not carry the auth token');
assert.match(app, /_bridge\.setServerUrl\?\.\(serverUrl\)/, 'existing bridge must rebind when localhost fallback changes');

console.log('AI_CHAT_BRIDGE_HANDSHAKE_RESILIENCE_OK');

import assert from 'node:assert/strict';
import { comfyWebSocketUrl } from './connection.ts';

assert.equal(
  comfyWebSocketUrl('http://192.168.100.7:8188', 'atelier_123'),
  'ws://192.168.100.7:8188/ws?clientId=atelier_123',
  'connects to the configured remote machine, not the Vesper browser hostname',
);
assert.equal(
  comfyWebSocketUrl('https://comfy.example.org', 'test ID'),
  'wss://comfy.example.org/ws?clientId=test+ID',
);
assert.equal(
  comfyWebSocketUrl('https://comfy.example.org/proxy/comfyui/', 'abc'),
  'wss://comfy.example.org/proxy/comfyui/ws?clientId=abc',
  'preserves reverse-proxy paths',
);
assert.throws(() => comfyWebSocketUrl('file:///etc/passwd', 'id'), /Invalid ComfyUI URL/);
console.log('ComfyUI websocket URL regression tests: passed');

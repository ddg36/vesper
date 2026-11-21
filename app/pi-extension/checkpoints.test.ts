// Run: node --experimental-strip-types pi-extension/checkpoints.test.ts
// A fake Pi and a fake vesper: an edit / write asks vesper to save its file
// first (the tool call's id, the path, the Pi's token), anything else asks
// nothing, and the tool is never blocked, not even when vesper is gone.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { installCheckpoints } from './checkpoints.ts';

const seen: { url?: string; auth?: string; body: any }[] = [];
const vesper = createServer((req, res) => {
  let raw = '';
  req.on('data', c => (raw += c));
  req.on('end', () => { seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(raw) }); res.end('{"saved":true}'); });
});
await new Promise<void>(r => vesper.listen(0, '127.0.0.1', r));
const port = (vesper.address() as any).port;

const handlers: ((event: any) => Promise<unknown>)[] = [];
const pi = { on: (name: string, h: any) => name === 'tool_call' && handlers.push(h) };
process.env.VESPER_URL = `http://127.0.0.1:${port}`;
process.env.VESPER_TOKEN = 'pi-token';
installCheckpoints(pi);
const call = (event: any) => handlers[0](event);

assert.equal(await call({ toolName: 'edit', toolCallId: 'call_1', input: { path: 'src/app.ts', edits: [] } }), undefined, 'an edit runs');
assert.equal(await call({ toolName: 'write', toolCallId: 'call_2', input: { path: '/abs/new.md', content: 'x' } }), undefined, 'a write runs');
assert.equal(await call({ toolName: 'bash', toolCallId: 'call_3', input: { command: 'rm x' } }), undefined);
assert.equal(await call({ toolName: 'read', toolCallId: 'call_4', input: { path: 'a' } }), undefined);
assert.deepEqual(seen, [
  { url: '/api/ai-chat/pi/checkpoint', auth: 'Bearer pi-token', body: { tool_call_id: 'call_1', path: 'src/app.ts' } },
  { url: '/api/ai-chat/pi/checkpoint', auth: 'Bearer pi-token', body: { tool_call_id: 'call_2', path: '/abs/new.md' } },
], 'only the two changes asked, each before it ran, with its own id and path');

// vesper gone: the change still runs (it just has no undo).
await new Promise(r => vesper.close(r));
assert.equal(await call({ toolName: 'edit', toolCallId: 'call_5', input: { path: 'a.ts' } }), undefined);

// Outside vesper nothing is installed.
delete process.env.VESPER_URL;
const bare: any[] = [];
installCheckpoints({ on: (_: string, h: any) => bare.push(h) });
assert.equal(bare.length, 0);
console.log('checkpoints extension ok');

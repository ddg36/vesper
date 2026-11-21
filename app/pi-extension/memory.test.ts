// Run: node --experimental-strip-types pi-extension/memory.test.ts
// A fake Pi and a fake vesper: the memory page ends up after the system
// prompt, an empty page or a gone vesper change nothing.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { installMemory } from './memory.ts';

let memory = '### 2026-09-28 — dark footer\n- Footer reads theme tokens';
const vesper = createServer((req, res) => {
  assert.equal(req.headers.authorization, 'Bearer pi-token');
  assert.equal(req.url, '/api/ai-chat/pi/memory');
  res.end(JSON.stringify({ memory }));
});
await new Promise<void>(r => vesper.listen(0, '127.0.0.1', r));
process.env.VESPER_URL = `http://127.0.0.1:${(vesper.address() as any).port}`;
process.env.VESPER_TOKEN = 'pi-token';

const handlers: ((event: any) => Promise<any>)[] = [];
installMemory({ on: (name: string, h: any) => name === 'before_agent_start' && handlers.push(h) });
const start = () => handlers[0]({ prompt: 'hi', systemPrompt: 'BASE' });

const out = await start();
assert.ok(out.systemPrompt.startsWith('BASE\n\n# Project memory\n'));
assert.ok(out.systemPrompt.endsWith('- Footer reads theme tokens'));

memory = '  ';
assert.equal(await start(), undefined, 'empty page: prompt untouched');

await new Promise(r => vesper.close(r));
assert.equal(await start(), undefined, 'vesper gone: the turn still starts');

delete process.env.VESPER_URL;
const bare: any[] = [];
installMemory({ on: (_: string, h: any) => bare.push(h) });
assert.equal(bare.length, 0);
console.log('memory extension ok');

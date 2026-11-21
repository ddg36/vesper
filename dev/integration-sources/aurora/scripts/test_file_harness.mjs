import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { installSearchTools, searchGlobs } from '../src/pi_tools/file-harness.mjs';

const root = resolve(import.meta.dirname, '..');
const fixture = await mkdtemp(join(tmpdir(), 'aurora-file-harness-'));
const sdk = process.env.AURORA_PI_SDK || 'C:/Users/Administrator/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/core/sdk.js';
const text = response => response.result?.content?.filter(x => x.type === 'text').map(x => x.text).join('\n') || response.error || '';
const summaries = [];
const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))];

async function hostClient(path) {
  const child = spawn(process.execPath, [path], { cwd: fixture, windowsHide: true,
    env: { ...process.env, AURORA_PI_SDK: sdk, AURORA_PI_TOOL_CWD: fixture, PI_OFFLINE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  let sequence = 0;
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  const reader = createInterface({ input: child.stdout });
  reader.on('line', line => {
    const message = JSON.parse(line);
    if (message.event) return;
    const waiter = pending.get(message.id);
    if (waiter) { pending.delete(message.id); clearTimeout(waiter.timer); waiter.resolve(message); }
  });
  child.on('exit', code => {
    for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.reject(new Error(`host exited ${code}: ${stderr}`)); }
    pending.clear();
  });
  return {
    request(method, fields = {}) {
      return new Promise((resolveRequest, reject) => {
        const id = String(++sequence);
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`timeout ${method}: ${stderr}`)); }, 20000);
        pending.set(id, { resolve: resolveRequest, reject, timer });
        child.stdin.write(JSON.stringify({ id, method, ...fields }) + '\n');
      });
    },
    async close() { child.stdin.end(); await once(child, 'close'); reader.close(); },
  };
}

async function runHost(path, label, check) {
  const client = await hostClient(path);
  const call = (tool, args) => client.request('execute', { tool, args });
  try {
    const ping = await client.request('ping'); assert.equal(ping.ok, true, ping.error);
    if (check) {
      assert(searchGlobs(fixture, '*.js').includes('!node_modules'));
      assert(!searchGlobs(join(fixture, 'node_modules'), '*.js').includes('!node_modules'));
      const catalog = await client.request('catalog');
      assert(catalog.result.tools.find(x => x.name === 'grep').parameters.properties.includeIgnored);
      const grep = await call('grep', { path: fixture, pattern: 'needle', literal: true });
      assert.equal(grep.ok, true, text(grep));
      assert.match(text(grep), /visible\.js:2: needle/);
      assert.match(text(grep), /visible\.js:1: before/);
      assert.doesNotMatch(text(grep), /node_modules|bundle\.min\.js|\.map|package-lock/);
      const explicit = await call('grep', { path: join(fixture, 'node_modules'), pattern: 'needle' });
      assert.match(text(explicit), /vendor\.js:1: needle/);
      const explicitGlob = await call('find', { path: fixture, pattern: '**/node_modules/*.js' });
      assert.match(text(explicitGlob), /vendor\.js/);
      const ignored = await call('find', { path: fixture, pattern: '*.js', includeIgnored: true });
      assert.match(text(ignored), /vendor\.js/);
      const found = await call('find', { path: fixture, pattern: '*.js' });
      assert.match(text(found), /visible\.js/); assert.doesNotMatch(text(found), /vendor|bundle/);
      const listed = await call('ls', { path: fixture });
      assert.doesNotMatch(text(listed), /node_modules|package-lock|bundle/);
      assert.match(text(await call('ls', { path: fixture, includeIgnored: true })), /node_modules/);
      const target = join(fixture, 'edit.txt');
      await writeFile(target, '\ufeffbefore\r\nold\r\nafter\r\nold\r\nafter\r\n');
      const edit = await call('edit', { path: target, edits: [{ oldText: 'old\nafter', newText: 'new\nafter', replaceAll: true, expectedReplacements: 2 }] });
      assert.equal(edit.ok, true, text(edit));
      assert.match(text(edit), /2: new/);
      assert.equal(await readFile(target, 'utf8'), '\ufeffbefore\r\nnew\r\nafter\r\nnew\r\nafter\r\n');
      const prior = await readFile(target, 'utf8');
      const bad = await call('edit', { path: target, edits: [{ oldText: 'new\nafter', newText: 'bad', expectedReplacements: 3 }] });
      assert.equal(bad.ok, false); assert.match(text(bad), /2: new/); assert.equal(await readFile(target, 'utf8'), prior);
      const fuzzy = await call('edit', { path: target, edits: [{ oldText: 'does not exist', newText: 'unsafe' }] });
      assert.equal(fuzzy.ok, false); assert.match(text(fuzzy), /Current source/); assert.equal(await readFile(target, 'utf8'), prior);
      await writeFile(target, 'first=0\nsecond=0\n');
      const concurrent = await Promise.all([
        call('edit', { path: target, edits: [{ oldText: 'first=0', newText: 'first=1', expectedReplacements: 1 }] }),
        call('edit', { path: target, edits: [{ oldText: 'second=0', newText: 'second=1', expectedReplacements: 1 }] }),
      ]);
      assert(concurrent.every(x => x.ok), concurrent.map(text).join('\n'));
      assert.equal(await readFile(target, 'utf8'), 'first=1\nsecond=1\n');
      const normal = await call('edit', { path: target, edits: [{ oldText: 'first=1', newText: 'first=2' }] });
      assert.equal(normal.ok, true, text(normal)); assert.match(text(normal), /1: first=2/);
    }
    for (const [tool, args] of [['ls', { path: fixture }], ['grep', { path: fixture, pattern: 'needle', literal: true }], ['read', { path: join(fixture, 'visible.js') }]]) {
      const durations = [];
      let bytes = 0;
      for (let i = 0; i < 30; i++) {
        const start = performance.now(); const result = await call(tool, args);
        assert.equal(result.ok, true, text(result)); durations.push(performance.now() - start); bytes = Buffer.byteLength(text(result));
      }
      summaries.push({ label, tool, iterations: durations.length, median_ms: +percentile(durations, .5).toFixed(3), p95_ms: +percentile(durations, .95).toFixed(3), bytes });
    }
  } finally { await client.close(); }
}

try {
  await mkdir(join(fixture, 'node_modules'));
  await writeFile(join(fixture, 'visible.js'), 'before\nneedle\nafter\n');
  await writeFile(join(fixture, 'node_modules', 'vendor.js'), 'needle\n'.repeat(300));
  await writeFile(join(fixture, 'bundle.min.js'), 'needle\n');
  await writeFile(join(fixture, 'bundle.js.map'), 'needle\n');
  await writeFile(join(fixture, 'package-lock.json'), 'needle\n');
  await runHost(join(root, 'user/backups/harness-audit-20261105/pi-tool-host.mjs'), 'before', false);
  await runHost(join(root, 'src/pi_tools/pi-tool-host.mjs'), 'after', true);

  // Repeated in-process async filesystem path: no transport/OS/browser claims.
  const tools = new Map(['ls', 'grep', 'find'].map(name => [name, { parameters: { properties: {} } }]));
  installSearchTools(tools, { resolvePath: value => resolve(fixture, value), ensureTool: async () => null });
  const ls = tools.get('ls'); const signal = new AbortController().signal;
  for (let i = 0; i < 200; i++) await ls.execute('', { path: fixture }, signal);
  global.gc?.();
  const before = { heap: process.memoryUsage().heapUsed, handles: process._getActiveHandles().length, requests: process._getActiveRequests().length };
  const started = performance.now();
  for (let i = 0; i < 10000; i++) await ls.execute('', { path: fixture }, signal);
  await new Promise(resolve => setImmediate(resolve)); global.gc?.();
  const after = { heap: process.memoryUsage().heapUsed, handles: process._getActiveHandles().length, requests: process._getActiveRequests().length };
  summaries.push({ label: 'ls_in_process_stress', iterations: 10000, elapsed_ms: +(performance.now() - started).toFixed(1), before, after });
  console.log(JSON.stringify({ ok: true, summaries }, null, 2));
} finally {
  // The only recursive deletion is this unique, verified OS-temp fixture.
  assert(fixture.startsWith(join(tmpdir(), 'aurora-file-harness-')));
  await rm(fixture, { recursive: true, force: true });
}

import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const start = source.indexOf('const _AURORA_HTTP_ORIGINS');
const end = source.indexOf('async function _vigiliaCancelBackend', start);
assert.ok(start >= 0 && end > start);
const code = source.slice(start, end) + '\n;globalThis.__fetchLocal = _auroraFetchLocal;';
const calls = [];
const ctx = vm.createContext({
  globalThis: null,
  Object, String, TypeError,
  fetch: async (url) => {
    calls.push(String(url));
    if (String(url).startsWith('http://localhost:7779')) throw new TypeError('Failed to fetch');
    return { ok: true, status: 200 };
  },
});
ctx.globalThis = ctx;
vm.runInContext(code, ctx);
const result = await ctx.__fetchLocal('/vigilia/ejecutar', { method: 'POST', body: '{}' });
assert.equal(result.ok, true);
assert.deepEqual(calls, [
  'http://localhost:7779/vigilia/ejecutar',
  'http://127.0.0.1:7779/vigilia/ejecutar',
]);
calls.length = 0;
await ctx.__fetchLocal('/vigilia/ejecutar', { method: 'POST', body: '{}' });
assert.deepEqual(calls, ['http://127.0.0.1:7779/vigilia/ejecutar'], 'fallback ganador debe quedar cacheado');
console.log('VIGILIA_LOCAL_BACKEND_FALLBACK_RUNTIME_OK');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/control-identities.js', 'utf8');
// Simula el backend real de Aurora (src/db/routes/endpoint_identidades.py) —
// reemplaza el mock de chrome.storage.local que este test usaba antes.
const backend = new Map(); // clave -> {label, role, actualizado}
const ctx = vm.createContext({
  globalThis: null,
  console, Date, String, Number, Object, Array, JSON,
  encodeURIComponent,
  AURORA: 'http://fake-aurora',
  _hdrs: () => ({ 'Content-Type': 'application/json' }),
  async fetch(url, opts = {}) {
    if (opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      const label = String(body.label || '').trim();
      const role = String(body.role || '').trim();
      if (!label && !role) backend.delete(body.clave);
      else backend.set(body.clave, { label, role, actualizado: Math.floor(Date.now() / 1000) });
      return { ok: true, json: async () => ({ ok: true }) };
    }
    const out = {};
    for (const [clave, v] of backend) out[clave] = v;
    return { ok: true, json: async () => out };
  },
});
ctx.globalThis = ctx;
vm.runInContext(source, ctx, { filename: 'control-identities.js' });
const api = ctx.AuroraControlIdentities;

const targetA = {
  endpointId: 'tab:11:0', providerId: 'chatgpt', conversationKey: '/c/abc',
  pageTitle: 'Proyecto Aurora — ChatGPT', tabId: 11,
};
const targetMoved = { ...targetA, endpointId: 'tab:99:0', tabId: 99 };
assert.equal(api.keyFor(targetA), api.keyFor(targetMoved), 'tabId must not participate in identity key');

let identity = api.resolve(targetA, {});
assert.equal(identity.label, 'Proyecto Aurora — ChatGPT');
assert.equal(identity.role, null);
assert.equal(identity.customLabel, false);

await api.set(targetA, { label: 'Aurora Control', role: 'NAVIGATOR' });
const entries = await api.load();
identity = api.resolve(targetMoved, entries);
assert.equal(identity.label, 'Aurora Control');
assert.equal(identity.role, 'NAVIGATOR');
assert.equal(identity.customLabel, true);
assert.equal(identity.customRole, true);

await api.clear(targetMoved);
identity = api.resolve(targetA, await api.load());
assert.equal(identity.label, 'Proyecto Aurora — ChatGPT');
assert.equal(identity.role, null);

console.log('CONTROL_CENTER_IDENTITIES_OK');

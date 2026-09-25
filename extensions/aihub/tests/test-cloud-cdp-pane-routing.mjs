import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const targets = [
  { id: 'tab-chatgpt', type: 'page', tabId: 77, url: 'https://chatgpt.com/c/external' },
  { id: 'iframe-left', type: 'other', url: 'https://chatgpt.com/' },
  { id: 'iframe-right', type: 'other', url: 'https://chatgpt.com/' },
];
const contexts = {
  'iframe-left': { surface: 'assistant-cloud', paneId: 'cloud:left' },
  'iframe-right': { surface: 'assistant-cloud', paneId: 'cloud:right' },
};
const evaluated = [];
const detachListeners = [];

const chrome = {
  debugger: {
    onDetach: { addListener(fn) { detachListeners.push(fn); } },
    async getTargets() { return targets; },
    async attach() {},
    async detach() {},
    async sendCommand(source, method, params = {}) {
      if (method === 'Runtime.evaluate') {
        evaluated.push(source.targetId || `tab:${source.tabId}`);
        return { result: { value: JSON.stringify(contexts[source.targetId] || null) } };
      }
      return {};
    },
  },
};

const context = vm.createContext({
  globalThis: null, chrome, URL, JSON, String, Number, Object, Array, Set, Map,
});
context.globalThis = context;
vm.runInContext(fs.readFileSync(
  'extensions/aihub/background/cdp-deliver.js', 'utf8',
), context, { filename: 'cdp-deliver.js' });

const resolved = await context.VesperCdpDeliver.resolverTarget(
  'chatgpt.com', 'https://chatgpt.com/', { paneId: 'cloud:right' },
);
assert.equal(resolved.ok, true);
assert.equal(resolved.targetId, 'iframe-right');
assert.equal(resolved.tabId, null);
assert.equal(evaluated.includes('tab:77'), false,
  'una solicitud con paneId nunca debe inspeccionar ni elegir la tab normal');

const missing = await context.VesperCdpDeliver.resolverTarget(
  'chatgpt.com', 'https://chatgpt.com/', { paneId: 'cloud:missing' },
);
assert.equal(missing.ok, false);
assert.match(missing.error, /sin target CDP para la sesión/);

// La segunda resolución usa la identidad cacheada del mismo pane.
const beforeCached = evaluated.length;
const cached = await context.VesperCdpDeliver.resolverTarget(
  'chatgpt.com', 'https://chatgpt.com/', { paneId: 'cloud:right' },
);
assert.equal(cached.targetId, 'iframe-right');
assert.equal(evaluated.length, beforeCached);

const uiTransport = fs.readFileSync('ui/components/shared/cloud-cdp.js', 'utf8');
assert.match(uiTransport, /targetUrl, paneId/,
  'la UI debe transportar paneId junto con targetUrl');

const cdpTransport = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
assert.match(cdpTransport, /const OPS_DESPERTAR = new Set\(\['despertar'\]\)/,
  'tool_snapshot es lectura de alta frecuencia y no debe ejecutar Page/Emulation wake en cada poll');
assert.doesNotMatch(cdpTransport, /OPS_DESPERTAR[^\n]*tool_snapshot/,
  'el watcher CDP no puede despertar Chromium varias veces por segundo mientras genera');
assert.match(cdpTransport,
  /insertValue = await deliver\(\{ \.\.\.target, op: 'text', payload \}\)/,
  'deliverFeedback debe conservar el target completo, incluido paneId, al insertar por CDP');

const backgroundTransport = fs.readFileSync('extensions/aihub/background.js', 'utf8');
assert.match(backgroundTransport, /paneId: String\(owner\.paneId \|\| ''\)/,
  'el resultado de Vesper Tools debe volver al mismo pane y no a otra sesión');

console.log('CLOUD_CDP_PANE_ROUTING_OK');

// The same persisted pane can be open in a sidepanel and a newtab. Scope
// both discovery and its cache to the requesting surface, even at one URL.
contexts['iframe-left'] = { paneId: 'cloud:shared', surfaceInstanceId: 'sidepanel' };
contexts['iframe-right'] = { paneId: 'cloud:shared', surfaceInstanceId: 'newtab' };
for (const [surfaceInstanceId, expected] of [['newtab', 'iframe-right'], ['sidepanel', 'iframe-left'], ['newtab', 'iframe-right']]) {
  const result = await context.VesperCdpDeliver.resolverTarget('chatgpt.com', 'https://chatgpt.com/', {
    paneId: 'cloud:shared', surfaceInstanceId,
  });
  assert.equal(result.targetId, expected, 'surface-scoped pane discovery/cache must not cross sessions');
}
const absentSurface = await context.VesperCdpDeliver.resolverTarget('chatgpt.com', 'https://chatgpt.com/', {
  paneId: 'cloud:shared', surfaceInstanceId: 'closed-window',
});
assert.equal(absentSurface.ok, false, 'never fall back to another surface with the same pane');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/navigator.js', 'utf8');

let sessionRules = new Map();
let listeners = { message: [], tabRemoved: [], webNav: [] };
let sentToTab = [];
let getSessionRulesSeed = [];

const chrome = {
  runtime: {
    onMessage: { addListener(fn) { listeners.message.push(fn); } },
  },
  tabs: {
    onRemoved: { addListener(fn) { listeners.tabRemoved.push(fn); } },
    async sendMessage(tabId, msg) { sentToTab.push({ tabId, msg }); },
  },
  webNavigation: {
    onCommitted: { addListener(fn) { listeners.webNav.push(fn); } },
    onHistoryStateUpdated: { addListener(fn) { listeners.webNav.push(fn); } },
    onReferenceFragmentUpdated: { addListener(fn) { listeners.webNav.push(fn); } },
  },
  declarativeNetRequest: {
    async updateSessionRules({ removeRuleIds = [], addRules = [] }) {
      for (const id of removeRuleIds) sessionRules.delete(id);
      for (const rule of addRules) sessionRules.set(rule.id, rule);
    },
    async getSessionRules() { return getSessionRulesSeed; },
  },
};

const eq = (a, b, m) => assert.equal(JSON.stringify(a), JSON.stringify(b), m);
const tick = () => new Promise(r => setTimeout(r, 0));

function reset() {
  sessionRules = new Map();
  listeners = { message: [], tabRemoved: [], webNav: [] };
  sentToTab = [];
  getSessionRulesSeed = [];
}
function loadModule() {
  const ctx = vm.createContext({ chrome, console });
  vm.runInContext(source, ctx, { filename: 'navigator.js' });
}
async function send(type, tabId, extra = {}) {
  let captured;
  listeners.message.at(-1)({ type, ...extra }, { tab: tabId == null ? undefined : { id: tabId } }, r => { captured = r; });
  await tick();
  return captured;
}
const fireNav = d => listeners.webNav.forEach(fn => fn(d));

// ============ DNR de sesión ============
reset(); loadModule(); await tick();
assert.equal(sessionRules.size, 0, 'sin pestañas armadas no hay regla DNR');

let res = await send('AURORA_NAV_TAB_ARM', 42);
assert.equal(res.ok, true);
assert.equal(res.tabId, 42);
assert.equal(sessionRules.size, 1);
const rule = sessionRules.get(9001);
eq(rule.condition.resourceTypes, ['sub_frame']);
eq(rule.condition.tabIds, [42]);
const removed = rule.action.responseHeaders.map(h => h.header).sort();
eq(removed, ['content-security-policy', 'content-security-policy-report-only', 'frame-options', 'x-frame-options']);
assert.ok(rule.action.responseHeaders.every(h => h.operation === 'remove'));

await send('AURORA_NAV_TAB_ARM', 7);
eq(sessionRules.get(9001).condition.tabIds.slice().sort((a, b) => a - b), [7, 42]);

listeners.tabRemoved.at(-1)(42);
await tick();
eq(sessionRules.get(9001).condition.tabIds, [7]);

listeners.tabRemoved.at(-1)(7);
await tick();
assert.equal(sessionRules.size, 0, 'sin pestañas armadas la regla se retira');

res = await send('AURORA_NAV_TAB_ARM', null);
assert.equal(res.ok, false);
assert.equal(sessionRules.size, 0);

// restart del SW con regla huérfana -> se limpia al cargar
sessionRules.set(9001, { id: 9001, condition: { tabIds: [999] } });
getSessionRulesSeed = [{ id: 9001 }];
loadModule();
await tick();
assert.equal(sessionRules.has(9001), false, 'regla de sesión huérfana se limpia en el arranque');

// ============ rastreo de URL vía webNavigation ============
reset(); loadModule(); await tick();
await send('AURORA_NAV_TAB_ARM', 42);

// commit sin expect ni binding -> no se enruta nada
fireNav({ tabId: 42, frameId: 5, url: 'https://x.com/random' });
assert.equal(sentToTab.length, 0, 'sin expect no se ata ningún panel');

// el shell avisa qué URL espera el panel; el primer commit que matchee ata el frameId
await send('AURORA_NAV_EXPECT', 42, { paneId: 'nav-1', url: 'https://x.com/' });
fireNav({ tabId: 42, frameId: 7, url: 'https://x.com/' });
eq(sentToTab.at(-1), { tabId: 42, msg: { type: 'AURORA_NAV_FRAME_URL', paneId: 'nav-1', url: 'https://x.com/' } }, 'primer commit ata frameId->paneId');

// commits posteriores en ese frameId (clic, SPA) ya van al panel sin expect
sentToTab = [];
fireNav({ tabId: 42, frameId: 7, url: 'https://x.com/articulo' });
eq(sentToTab.at(-1)?.msg, { type: 'AURORA_NAV_FRAME_URL', paneId: 'nav-1', url: 'https://x.com/articulo' }, 'frameId atado enruta navegaciones siguientes');

// otro frameId sin binding sigue sin enrutar
sentToTab = [];
fireNav({ tabId: 42, frameId: 9, url: 'https://otro.com/' });
assert.equal(sentToTab.length, 0, 'un frame no atado no filtra URLs a un panel ajeno');

// AURORA_NAV_FORGET suelta el binding
await send('AURORA_NAV_FORGET', 42, { paneId: 'nav-1' });
sentToTab = [];
fireNav({ tabId: 42, frameId: 7, url: 'https://x.com/tras-forget' });
assert.equal(sentToTab.length, 0, 'tras FORGET el frameId deja de enrutar');

// cerrar la pestaña limpia expects y bindings
await send('AURORA_NAV_EXPECT', 42, { paneId: 'nav-2', url: 'https://y.com/' });
listeners.tabRemoved.at(-1)(42);
await tick();
sentToTab = [];
fireNav({ tabId: 42, frameId: 3, url: 'https://y.com/' });
assert.equal(sentToTab.length, 0, 'al cerrar la pestaña se descartan expects pendientes');

console.log('NAVIGATOR_DNR_OK');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const manifest = JSON.parse(fs.readFileSync('extensions/aihub/manifest.json', 'utf8'));
const bg = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
const chatgpt = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8');

const providers = [
  ['chatgpt.com', 'relay-chatgpt.js', 'chatgpt.js'],
  ['chat.openai.com', 'relay-chatgpt.js', 'chatgpt.js'],
  ['gemini.google.com', 'relay-gemini.js', 'gemini.js'],
];
for (const [host, relay, driver] of providers) {
  const matching = manifest.content_scripts.filter(entry => entry.matches?.some(pattern => pattern.includes(host)));
  assert.ok(matching.some(entry => entry.js.some(file => file.endsWith('/' + relay))), host + ': relay');
  assert.ok(matching.some(entry => entry.js.some(file => file.endsWith('/' + driver))), host + ': Vigilia driver');
  assert.ok(matching.some(entry => entry.js.some(file => file.endsWith('/arranque-main.js'))), host + ': agent tools');
  assert.ok(matching.some(entry => entry.js.some(file => file.endsWith('/arranque-isolated.js'))), host + ': tool controls');
  assert.ok(reinjector.includes("'" + host + "': 'content-scripts/relay/providers/"), host + ': relay re-injector');
  assert.ok(reinjector.includes("'" + host + "': 'content-scripts/vigilia/dom/proveedores/"), host + ': Vigilia re-injector');
}
const bold = manifest.content_scripts.find(entry => entry.js.includes('content-scripts/bold-hud.js'));
assert.ok(bold && bold.matches.includes('<all_urls>'), 'Bold Green must run on ChatGPT and Gemini');
assert.ok(manifest.content_scripts.some(entry =>
  entry.js.includes('content-scripts/relay/providers/relay-chatgpt-capture.js')),
  'CDP composer access must be preserved');
assert.doesNotMatch(bg, /_vigiliaLegacyTextWatchDisabled|native_mcp_provider/,
  'Native MCP must not disable website agent tools');
assert.match(chatgpt, /instalarCapturaPensamientoFalso\(\)/);
assert.match(chatgpt, /type: 'AURORA_VIGILIA_STEERING', action: 'ensure_watch'/);

// Stress the actual scheduling branch without opening or modifying a browser tab.
const from = chatgpt.indexOf('    let ultimoChequeo = 0;', chatgpt.indexOf('const instalarCapturaPensamientoFalso'));
const observeAt = chatgpt.indexOf('observadorPensamientoFalso.observe(', from);
const to = chatgpt.lastIndexOf('    try {', observeAt);
assert.ok(from > 0 && observeAt > from && to > from);
let mutation = null;
const sent = [];
const stats = { callbacks: 0, generando: 0, sets: 0 };
const state = {
  MutationObserver: class { constructor(callback) { mutation = callback; } },
  Date, setTimeout, clearTimeout,
  _statsCaptura: stats,
  _generandoPrevio: false, ultimoBarrerWorked: 0, ultimoSnapshot: 0,
  pensamientoFalsoCapturado: { texto: '' },
  visibleStop: () => false,
  document: { querySelectorAll: () => [] },
  window: { postMessage: msg => sent.push(msg) },
  observe: { getAssistantTurns: () => [], getTurnId: () => '' },
  expandirTrabajoNativo() {},
  textRoots: () => [], markdownRoots: () => '',
  globalThis: { __auroraRelayV2: {} },
  observadorPensamientoFalso: null,
};
vm.runInNewContext(chatgpt.slice(from, to), state);
assert.equal(typeof mutation, 'function');
for (let n = 0; n < 2000; n++) mutation();
assert.ok(stats.callbacks <= 2, '2000 DOM mutations must not trigger 2000 full DOM scans');
await new Promise(resolve => setTimeout(resolve, 110));
assert.ok(stats.callbacks <= 3, 'Pending mutations must coalesce into one trailing check');
assert.ok(stats.callbacks > 0, 'Observer must still detect DOM updates');
console.log('CHATGPT_GEMINI_WEB_AGENT_TOOLS_AND_BOLD_PRESERVED_OK');
console.log('CHATGPT_OBSERVER_2000_MUTATIONS_COALESCED', stats.callbacks, 'full DOM evaluations');

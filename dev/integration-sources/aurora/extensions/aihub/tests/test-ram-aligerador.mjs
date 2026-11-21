import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const manifest = JSON.parse(fs.readFileSync('extensions/aihub/manifest.json', 'utf8'));
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const features = fs.readFileSync('ui/modules/ajustes/scripts/features.js', 'utf8');
const ajustes = fs.readFileSync('ui/modules/ajustes/view/ajustes.js', 'utf8');
const addonsIso = fs.readFileSync('extensions/aihub/content-scripts/addons-isolated.js', 'utf8');

// --- wiring: puente de add-ons ---
const addonBlock = manifest.content_scripts.find(c => c.js.includes('content-scripts/addons-isolated.js'));
assert.ok(addonBlock, 'addons-isolated.js declarado en el manifest');
assert.ok(addonBlock.matches.includes('<all_urls>'), 'addons-isolated corre en todas las webs (proveedores + YouTube)');
assert.equal(addonBlock.run_at, 'document_start', 'addons-isolated corre temprano');
assert.match(reinjector, /VIGILIA_ISOLATED[\s\S]*addons-isolated\.js/, 'reinjector reinjecta addons-isolated');
assert.match(reinjector, /VIGILIA_FOUNDATION_MAIN[\s\S]*aligerador\.js/, 'reinjector reinjecta aligerador.js (MAIN)');
const vigMain = manifest.content_scripts.find(c => c.world === 'MAIN' && c.js.includes('content-scripts/vigilia/arranque-main.js'));
assert.ok(vigMain.js.includes('content-scripts/vigilia/aligerador.js'), 'aligerador.js en el bloque MAIN de Vigilia');

assert.match(background, /AURORA_ADDONS_GET/, 'background responde el estado de los add-ons');
assert.match(background, /AURORA_ADDONS_SET/, 'background recibe el cambio de add-ons');
assert.match(background, /_broadcastAddons/, 'background difunde a las tabs');
assert.match(background, /_ADDON_INJECT/, 'background sabe re-inyectar cada add-on');
assert.match(background, /_addonOn\(states, k\) && !_addonOn\(previous, k\)/,
  'encender en caliente: re-inyecta solo los add-ons que pasaron de OFF a ON');
assert.match(background, /chrome\.scripting\.executeScript[\s\S]*files: spec\.files/,
  'el encendido en caliente usa chrome.scripting.executeScript');
assert.match(addonsIso, /globalThis\.__auroraSteeringControl = null/,
  'al apagar se limpia el global (si no, re-encender no re-monta)');
assert.match(background, /db\/ajustes\/centro_mando/, 'la verdad de los flags vive en la DB de Aurora');
const bgZona = background.slice(
  background.indexOf('function _ensureAddonStates'),
  background.indexOf('const _ADDON_TAB_URLS'),
);
assert.ok(bgZona.length > 50, 'zona _ensureAddonStates localizada');
assert.doesNotMatch(bgZona, /chrome\.storage/, 'los add-ons NO usan chrome.storage');

// --- features / panel ---
assert.match(features, /addonSteering:\s*true/, 'flag addonSteering');
assert.match(features, /EXTENSION_BROADCAST_FLAGS/, 'lista de flags que van al service worker');
assert.match(features, /dataset\.auroraAddonSteering/, 'features aplica el dataset del add-on');
assert.match(ajustes, /Add-ons de aihub/, 'sección de add-ons en Ajustes');
assert.match(ajustes, /Moderados/, 'sección separa moderados de opcionales');
assert.match(ajustes, /vitales.*no se apagan/i, 'aclara que relay/Vigilia/circuito son vitales');
assert.match(ajustes, /AURORA_ADDONS_SET/, 'el toggle avisa al service worker');

// --- gates en los content scripts ---
for (const [file, attr] of [
  ['content-scripts/vigilia/puente/steering-isolated.js', 'auroraAddonSteering'],
  ['content-scripts/vigilia/puente/progreso-isolated.js', 'auroraAddonProgreso'],
  ['content-scripts/bold-hud.js', 'auroraBoldGreen'],
  ['content-scripts/yt-captures.js', 'auroraAddonYtCaptures'],
  ['content-scripts/yt-noambient.js', 'auroraAddonYtNoAmbient'],
]) {
  const src = fs.readFileSync(`extensions/aihub/${file}`, 'utf8');
  assert.match(src, new RegExp(`dataset[?.]*\\.${attr} === '0'`),
    `${file}: guarda de add-on por dataset.${attr}`);
}

// circuito NUNCA se apaga
assert.doesNotMatch(ajustes, /circuito/i.test('x') ? /addonCircuito/ : /addonCircuito/, 'no hay toggle para circuito');
assert.match(addonsIso, /DEFAULT_ON = new Set/, 'los add-ons tienen default encendido salvo que la DB diga lo contrario');
assert.match(addonsIso, /__auroraSteeringControl\?\.dispose/, 'apagar un add-on ISOLATED lo desmonta en caliente');

// --- lógica de aligerador.js con DOM falso ---
function fakeEl() { return { nodeType: 1, isConnected: true, style: {}, dataset: {} }; }
const turnos = Array.from({ length: 10 }, fakeEl);
const cvTouched = () => turnos.filter(t => t.dataset.auroraCv === '1');
const doc = {
  documentElement: { dataset: { auroraRamAligerador: '1' } },
  body: {},
  querySelectorAll: sel => (sel === '[data-aurora-cv="1"]' ? cvTouched() : []),
};
const g = {
  document: doc, location: { href: 'https://chatgpt.com/c/x', hostname: 'chatgpt.com' }, window: null,
  MutationObserver: class { observe() {} disconnect() {} },
  setTimeout: (fn) => { fn(); return 1; }, clearTimeout: () => {},
  __vigiliaContrato: { driverDe: () => ({ turnosDelModelo: () => turnos, raizTurnos: () => doc.body }) },
};
g.window = g; g.globalThis = g;
g.window.addEventListener = () => {}; g.window.removeEventListener = () => {};
vm.createContext(g);
vm.runInContext(fs.readFileSync('extensions/aihub/content-scripts/vigilia/aligerador.js', 'utf8'), g);
assert.equal(cvTouched().length, 4, 'con 10 turnos y MANTENER=6, 4 viejos reciben content-visibility');
assert.equal(turnos[9].style.contentVisibility, undefined, 'el último turno queda intacto');
doc.documentElement.dataset.auroraRamAligerador = '0';
g.__auroraAligerador.reevaluar();
assert.equal(cvTouched().length, 0, 'al apagar se restauran todos los turnos');

console.log('AIHUB_ADDONS_OK');

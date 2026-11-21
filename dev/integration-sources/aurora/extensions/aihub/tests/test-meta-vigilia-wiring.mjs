import assert from 'node:assert/strict';
import fs from 'node:fs';

const manifest = JSON.parse(fs.readFileSync('extensions/aihub/manifest.json', 'utf8'));
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const cloudCdp = fs.readFileSync('ui/components/shared/cloud-cdp.js', 'utf8');
const metaDriver = fs.readFileSync('extensions/aihub/content-scripts/vigilia/dom/proveedores/meta.js', 'utf8');
const metaRelay = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-meta.js', 'utf8');

const HOSTS = ['*://meta.ai/*', '*://www.meta.ai/*'];

for (const host of HOSTS) {
  assert.ok((manifest.host_permissions || []).includes(host), `host_permissions debe incluir ${host}`);
}

const relayBlock = manifest.content_scripts.find(c =>
  c.js.includes('content-scripts/relay/providers/relay-meta.js'));
assert.ok(relayBlock, 'debe existir el bloque relay de Meta');
for (const h of HOSTS) assert.ok(relayBlock.matches.includes(h), `el bloque relay debe matchear ${h}`);
assert.deepEqual(relayBlock.js, [
  'content-scripts/vigilia/circuito.js',
  'content-scripts/relay/relay-contract.js',
  'content-scripts/relay/relay-utils.js',
  'content-scripts/relay/providers/relay-meta.js',
]);

const vigiliaMain = manifest.content_scripts.find(c =>
  c.world === 'MAIN' && c.js.includes('content-scripts/vigilia/arranque-main.js'));
assert.ok(vigiliaMain.matches.includes('*://www.meta.ai/*'), 'Meta debe activar Vigilia MAIN');
assert.ok(vigiliaMain.js.includes('content-scripts/vigilia/dom/proveedores/meta.js'),
  'Vigilia MAIN debe cargar el driver Meta');

const vigiliaIso = manifest.content_scripts.find(c =>
  c.world === 'ISOLATED' && c.js.includes('content-scripts/vigilia/arranque-isolated.js'));
assert.ok(vigiliaIso.matches.includes('*://www.meta.ai/*'), 'Meta debe activar el puente ISOLATED');

assert.match(metaRelay, /id: 'meta', version: 1/);
assert.match(metaRelay, /\(\^\|\\\.\)meta\\\.ai\$/, 'el relay debe matchear meta.ai anclado');
assert.match(metaRelay, /data-testid="composer-input"/);
assert.match(metaRelay, /data-testid="composer-send-button"/);
assert.match(metaRelay, /data-testid="composer-stop-button"/);
assert.match(metaRelay, /data-streaming-complete/, 'completion vía atributo de streaming');
assert.match(metaRelay, /HTMLTextAreaElement\.prototype, 'value'/, 'insert vía setter nativo del textarea');
// insertText no debe enfocar el composer (un <textarea> no lo necesita).
const insertBody = metaRelay.slice(metaRelay.indexOf('async insertText'), metaRelay.indexOf('submit(input'));
assert.doesNotMatch(insertBody, /focus/, 'insertText no debe tocar el foco');
// submit/stop devuelven el foro al usuario si el sitio se lo roba.
assert.match(metaRelay, /clickKeepingFocus/, 'submit/stop deben usar clickKeepingFocus (restaura foco robado por el sitio)');
assert.match(metaRelay, /clickSinRobarFoco\(button\); return true/, 'submit no clickea el botón directo');
const relayUtils = fs.readFileSync('extensions/aihub/content-scripts/relay/relay-utils.js', 'utf8');
assert.match(relayUtils, /function clickKeepingFocus/, 'relay-utils expone clickKeepingFocus');
assert.match(relayUtils, /el\.shadowRoot && el\.shadowRoot\.activeElement/, 'activeElementDeep perfora shadow roots (panel de Aurora)');
assert.match(relayUtils, /clickKeepingFocus, /, 'clickKeepingFocus exportado en relay.utils');
assert.match(metaRelay, /ur-code-block/, 'debe manejar el widget de código Tree/Raw');
assert.match(metaRelay, /composerMaxChars: COMPOSER_MAX_CHARS/);

assert.match(metaDriver, /id: 'meta'/);
assert.match(metaDriver, /\(\^\|\\\.\)meta\\\.ai\$/);
assert.match(metaDriver, /getAssistantTurns|readAssistant/);

assert.match(reinjector, /'meta\.ai': 'content-scripts\/relay\/providers\/relay-meta\.js'/);
assert.match(reinjector, /'www\.meta\.ai': 'content-scripts\/relay\/providers\/relay-meta\.js'/);
assert.match(reinjector, /'meta\.ai': 1, 'www\.meta\.ai': 1/, 'reinjector espera relay Meta v1');
assert.match(reinjector, /VIGILIA_HOSTS[\s\S]*'meta\.ai'/, 'meta.ai entre los hosts agentic de Vigilia');
assert.match(reinjector, /'meta\.ai': 'content-scripts\/vigilia\/dom\/proveedores\/meta\.js'/);

assert.match(background, /host === 'meta\.ai' \|\| host\.endsWith\('\.meta\.ai'\)\) return 'meta'/);
assert.match(cloudCdp, /host === 'meta\.ai' \|\| host\.endsWith\('\.meta\.ai'\)\) return 'meta'/);
assert.match(cloudCdp, /meta: 'meta\.ai'/);

// Sesión espejo en Aurora: sin esto no aparecen reprocesar / prompt rápido /
// adjuntar mensaje para la tab de Meta.
const extTabs = fs.readFileSync('ui/components/ai-chat/external-tab-sessions.js', 'utf8');
assert.match(extTabs, /meta: 'Meta AI'/, 'Meta debe estar en PROVIDER_LABELS (SUPPORTED)');
assert.match(extTabs, /case 'meta': return \/\^\\\/\(\?:prompt\|c\)/, 'ruta de conversación de Meta reconocida');
assert.match(background, /_VIGILIA_CDP_PROVIDERS = new Set\(\[[^\]]*'meta'/, 'meta entre los providers con watch CDP');

console.log('META_VIGILIA_WIRING_OK');

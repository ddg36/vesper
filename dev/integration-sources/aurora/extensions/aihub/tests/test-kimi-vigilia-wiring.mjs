import assert from 'node:assert/strict';
import fs from 'node:fs';

const manifest = JSON.parse(fs.readFileSync('extensions/aihub/manifest.json', 'utf8'));
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const cloudCdp = fs.readFileSync('ui/components/shared/cloud-cdp.js', 'utf8');
const kimiDriver = fs.readFileSync('extensions/aihub/content-scripts/vigilia/dom/proveedores/kimi.js', 'utf8');
const kimiRelay = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-kimi.js', 'utf8');

// Kimi migró de kimi.moonshot.cn a kimi.com y ahora también sirve la app en
// kimi.ai. Los tres dominios deben activar exactamente el mismo stack.
const KIMI_HOSTS = ['*://kimi.moonshot.cn/*', '*://kimi.com/*', '*://www.kimi.com/*', '*://kimi.ai/*', '*://www.kimi.ai/*'];

for (const host of ['*://kimi.ai/*', '*://www.kimi.ai/*']) {
  assert.ok((manifest.host_permissions || []).includes(host), `host_permissions debe incluir ${host}`);
}

const kimiBlocks = (manifest.content_scripts || []).filter(entry =>
  Array.isArray(entry.matches) && entry.matches.some(m => m.includes('kimi.com')));
assert.ok(kimiBlocks.length >= 4, 'Kimi debe aparecer en los bloques relay + vigilia (MAIN e ISOLATED)');
for (const block of kimiBlocks) {
  for (const host of KIMI_HOSTS) {
    assert.ok(block.matches.includes(host),
      `el bloque ${block.js?.[0]} debe listar ${host} junto a los otros dominios de Kimi`);
  }
}

const mainVigilia = kimiBlocks.find(b => b.js.includes('content-scripts/vigilia/dom/proveedores/kimi.js'));
assert.ok(mainVigilia, 'Vigilia MAIN debe cargar el driver Kimi en los hosts de Kimi');

assert.match(kimiDriver, /\(kimi\\\.com\|kimi\\\.ai\|kimi\\\.moonshot\\\.cn\)/,
  'el driver Vigilia de Kimi debe aplicar a los tres dominios');
assert.match(kimiRelay, /\(kimi\\\.com\|kimi\\\.ai\|kimi\\\.moonshot\\\.cn\)/,
  'el relay de Kimi debe hacer match en los tres dominios');
assert.match(kimiRelay, /id: 'kimi', version: 6/,
  'bump de version: agregar un dominio debe invalidar el adapter viejo por reinyección');

// El reinjector conoce cada host de Kimi -> mismos scripts, misma version.
for (const host of ['kimi.com', 'www.kimi.com', 'kimi.ai', 'www.kimi.ai']) {
  assert.ok(
    reinjector.includes(`'${host}': 'content-scripts/relay/providers/relay-kimi.js'`),
    `el reinjector debe restaurar el relay Kimi en ${host}`);
  assert.ok(
    reinjector.includes(`'${host}': 'content-scripts/vigilia/dom/proveedores/kimi.js'`),
    `el reinjector debe restaurar el driver Vigilia Kimi en ${host}`);
}
assert.match(reinjector, /'kimi\.ai':\s*6/, 'el reinjector debe esperar relay Kimi v6 en kimi.ai');
assert.match(reinjector, /VIGILIA_HOSTS[\s\S]*'kimi\.ai'/, 'kimi.ai debe estar entre los hosts agentic de Vigilia');

// Detección provider->id por URL en background.js y en la UI.
for (const src of [background, cloudCdp]) {
  assert.match(src, /host === 'kimi\.ai' \|\| host\.endsWith\('\.kimi\.ai'\)/,
    'la detección de provider por URL debe reconocer kimi.ai');
}

// El controlador de foundation MAIN debe reinyectar limites.js (controlador
// único de los límites de batch) antes que validar.js.
assert.match(reinjector, /VIGILIA_FOUNDATION_MAIN = \[\s*\n\s*'content-scripts\/vigilia\/circuito\.js',\s*\n\s*'content-scripts\/vigilia\/limites\.js'/,
  'circuito.js (interruptor) y luego limites.js deben reinyectarse primero en la fundación MAIN');

console.log('KIMI_VIGILIA_WIRING_OK');

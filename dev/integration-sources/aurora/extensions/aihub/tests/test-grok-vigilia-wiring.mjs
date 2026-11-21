import assert from 'node:assert/strict';
import fs from 'node:fs';

const manifest = JSON.parse(fs.readFileSync('extensions/aihub/manifest.json', 'utf8'));
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
const relay = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-grok.js', 'utf8');
const driver = fs.readFileSync('extensions/aihub/content-scripts/vigilia/dom/proveedores/grok.js', 'utf8');

const scripts = manifest.content_scripts || [];
const main = scripts.find(entry => entry.world === 'MAIN'
  && Array.isArray(entry.js) && entry.js.includes('content-scripts/vigilia/arranque-main.js'));
assert.ok(main, 'debe existir la fundación MAIN de Vigilia');
assert.ok(main.matches.includes('*://grok.com/*'), 'Grok debe activar Vigilia MAIN');
assert.ok(main.js.includes('content-scripts/vigilia/dom/proveedores/grok.js'), 'MAIN debe cargar el driver Grok');

const isolated = scripts.find(entry => entry.world === 'ISOLATED'
  && Array.isArray(entry.js) && entry.js.includes('content-scripts/vigilia/puente/steering-isolated.js'));
assert.ok(isolated, 'debe existir el puente ISOLATED de Vigilia');
assert.ok(isolated.matches.includes('*://grok.com/*'), 'Grok debe cargar los controles flotantes');

assert.match(driver, /id:\s*'grok'/);
assert.match(driver, /findProvider\?\.\(location\)/, 'el driver debe compartir el adapter Relay V2');
assert.match(driver, /__vigiliaContrato\?\.registrar\(driver\)/, 'el driver debe registrarse en el contrato');
assert.match(relay, /id:\s*'grok',\s*version:\s*5/, 'la versión del relay Grok debe subir a v5');
assert.match(relay, /aria-label="Ask Grok anything"/, 'el composer real de Grok debe estar contemplado');
assert.match(reinjector, /'grok\.com':\s*5/, 'el reinjector debe esperar relay Grok v5');
assert.match(reinjector, /VIGILIA_HOSTS[\s\S]*'grok\.com'/, 'Grok debe estar entre los hosts de Vigilia');
assert.match(reinjector, /'grok\.com':\s*'content-scripts\/vigilia\/dom\/proveedores\/grok\.js'/,
  'la reinyección debe restaurar el driver Grok');
assert.match(reinjector, /contractIndex = VIGILIA_FOUNDATION_MAIN\.indexOf/,
  'la reinyección debe cargar contrato.js antes del driver del proveedor');

console.log('GROK_VIGILIA_WIRING_OK');

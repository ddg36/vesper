import assert from 'node:assert/strict';
import fs from 'node:fs';
const src=fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/progreso-isolated.js','utf8');
const bg=fs.readFileSync('extensions/aihub/background.js','utf8');
assert.match(src,/contain:layout style paint/,
  'el host visual debe aislar su coste de layout/paint');
// A diferencia del viejo actuando-isolated.js (que prohibía cualquier
// animación continua), acá el ícono de fase SÍ puede animar en loop -- puede
// durar lo que tarde la tool -- pero tiene que estar detrás de
// prefers-reduced-motion, nunca corriendo suelta para todo el mundo.
assert.match(src,/@media\s*\(prefers-reduced-motion:\s*no-preference\)\s*\{/,
  'las animaciones en loop deben estar condicionadas a prefers-reduced-motion');
assert.doesNotMatch(src,/requestAnimationFrame\(|getAnimations\(|AudioContext|backdrop-filter/i,
  'el control no debe usar rAF, escaneo de animaciones, audio ni backdrop-filter');
// setInterval sigue permitido (los HIDE_MS de autohide), pero solo si cada
// uno tiene su clearInterval -- eso ya lo cubre test-no-runaway-loops.mjs
// para todos los content scripts, acá no hace falta repetirlo.
const monitorStart = bg.indexOf('async function _vigiliaMonitorCdp');
const monitorEnd = bg.indexOf('async function _vigiliaStartCdpWatch', monitorStart);
assert.ok(monitorStart >= 0 && monitorEnd > monitorStart);
const monitorBody = bg.slice(monitorStart, monitorEnd);
assert.match(monitorBody,/finally \{[\s\S]*AuroraCdpDeliver\?\.soltar\?\./,
  'el lease CDP debe liberarse al terminar el watcher trigger-only');
console.log('VIGILIA_INDICATOR_PERF_OK');

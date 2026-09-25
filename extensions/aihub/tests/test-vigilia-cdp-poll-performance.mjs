import assert from 'node:assert/strict';
import fs from 'node:fs';

const bg = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const cdp = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');

const stateStart = cdp.indexOf('generation_state: () =>');
const stateEnd = cdp.indexOf('// Lectura autoritativa para Vesper Tools', stateStart);
assert.ok(stateStart >= 0 && stateEnd > stateStart, 'debe existir generation_state ligero');
const state = cdp.slice(stateStart, stateEnd);
assert.match(state, /driver\.estaGenerando/);
assert.doesNotMatch(state, /innerText|textContent|getClientRects|querySelectorAll\?\.\('pre'\)|validar\(/,
  'el poll de generación no debe leer texto/layout ni parsear tools');

const monitorStart = bg.indexOf('async function _vigiliaMonitorCdp');
const monitorEnd = bg.indexOf('async function _vigiliaStartCdpWatch', monitorStart);
assert.ok(monitorStart >= 0 && monitorEnd > monitorStart);
const monitor = bg.slice(monitorStart, monitorEnd);
const statePos = monitor.indexOf('_vigiliaCdpGenerationState(owner)');
const snapshotPos = monitor.indexOf('_vigiliaCdpSnapshot(owner)');
assert.ok(statePos >= 0 && snapshotPos > statePos,
  'el watcher debe consultar estado ligero antes del snapshot completo');
assert.match(monitor, /if \(generating\)[\s\S]*?_vigiliaPause\(450\);[\s\S]*?continue;/,
  'durante streaming debe continuar sin materializar texto');
assert.match(monitor, /if \(!watch\.cycleScoped && Date\.now\(\) - lastHealthAt/,
  'provider_health pesado no debe correr en ciclos trigger-only');

// El marco de debug es UNA sola línea: un <div> fixed inset:0 con `border`.
// Cero animación / gradiente / glow / blur -> cero costo de compositor durante
// una generación larga. (Rediseño animado pendiente, aparte.)
const frameStart = cdp.indexOf('function indicatorFrameExpression');
const frameBody = cdp.slice(frameStart, cdp.indexOf('async function paintIndicatorOverlay'));
assert.match(frameBody, /pointer-events:none/, 'el marco no intercepta eventos');
assert.match(frameBody, /border:\$\{width\}px solid/, 'el marco es una sola línea sólida');
assert.doesNotMatch(frameBody, /\.animate\(|@keyframes|requestAnimationFrame|setInterval/,
  'sin animación: no repinta ni recompone nada por frame');
assert.doesNotMatch(frameBody, /blur\(|filter:|repeating-linear-gradient|conic-gradient|hue-rotate|will-change/,
  'sin blur, sin filtros, sin gradientes — cero costo de compositor');

const paneHot = cdp.indexOf('Hot path del watcher');
const getTargetsBeforeHot = cdp.lastIndexOf('chrome.debugger.getTargets()', paneHot);
const targetParaStart = cdp.lastIndexOf('async function targetPara', paneHot);
assert.ok(getTargetsBeforeHot < targetParaStart,
  'el cache de pane adjunto debe evitar getTargets antes del hot path');

console.log('VIGILIA_CDP_POLL_PERF_OK');

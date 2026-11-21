import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const cycleSrc = fs.readFileSync('extensions/aihub/content-scripts/vigilia/ciclo/ciclo.js', 'utf8');
const writerSrc = fs.readFileSync('extensions/aihub/content-scripts/vigilia/dom/escritor/escritor.js', 'utf8');
const bootSrc = fs.readFileSync('extensions/aihub/content-scripts/vigilia/arranque.js', 'utf8');

assert.match(bootSrc, /autoridad:\s*'cdp_authoritative'/);
assert.match(cycleSrc, /const cdpAuthoritative = autoridad === 'cdp_authoritative'/);
assert.match(cycleSrc, /const suscripcion = cdpAuthoritative[\s\S]{0,500}sensor\.crear/);
assert.match(cycleSrc, /function rescatarPendiente\(\)[\s\S]{0,180}if \(cdpAuthoritative\) return false/);
assert.match(writerSrc, /if \(!cdpAuthoritative\) globalThis\.addEventListener\?\.\('input'/);
assert.match(writerSrc, /if \(cdpAuthoritative\) return fallar\('escritor DOM desactivado: CDP autoritativo'/);
assert.doesNotMatch(bootSrc, /boton\.click\(\)/);
assert.match(bootSrc, /AURORA_VIGILIA_STOP_REQUEST[\s\S]{0,1800}AURORA_SESSION_STOP_CDP/,
  'el botón Detener Aurora debe activar el kill-switch de sesión, no sólo parar generación');
assert.doesNotMatch(bootSrc, /AURORA_VIGILIA_STOP_REQUEST[\s\S]{0,1800}VIGILIA_STOP_GENERATION_CDP/,
  'el botón violeta no puede conservar la semántica antigua de stop-generation únicamente');

let sensorCreates = 0;
let observerCreates = 0;
let inputListeners = 0;
const root = { dataset: {} };
const ctx = vm.createContext({
  globalThis: null, console, Date, Math, JSON, Object, Array, String, Number,
  Boolean, Error, SyntaxError, RegExp, Promise, Map, Set, WeakMap, WeakSet,
  queueMicrotask, setTimeout, clearTimeout,
  location: { hostname: 'chatgpt.com', pathname: '/c/full-cdp' },
  document: { body: {}, documentElement: root },
  MutationObserver: class { constructor() { observerCreates++; } observe() {} disconnect() {} },
  addEventListener(type) { if (type === 'input') inputListeners++; },
  removeEventListener() {},
});
ctx.globalThis = ctx;
vm.runInContext(cycleSrc, ctx, { filename: 'ciclo.js' });
vm.runInContext(writerSrc, ctx, { filename: 'escritor.js' });

const driver = {
  composer: () => null,
  idTurno: () => '',
  estaGenerando: () => false,
  raizTurnos: () => ({}),
};
const writer = await ctx.__vigiliaEscritor.crear(driver, { autoridad: 'cdp_authoritative' });
assert.equal(observerCreates, 0, 'crear el escritor autoritativo no debe instalar MutationObserver');
assert.equal(inputListeners, 0, 'crear el escritor autoritativo no debe registrar listener global de input');

const cycle = ctx.__vigiliaCiclo.crear({
  driver,
  sensor: { crear() { sensorCreates++; return { dispose() {} }; } },
  lector: { leer: () => ({ turno: null }), iniciarCiclo: () => null },
  validar: () => ({ ok: false }),
  escritor: writer,
  cliente: { incidencia() {}, idPara() { return 'x'; } },
  memoria: { inciertos: () => [] },
  bitacora: { para: () => () => {}, guardar() {} },
  autoridad: 'cdp_authoritative',
});
assert.equal(sensorCreates, 0, 'CDP authoritative must not instantiate the DOM sensor');
assert.equal(cycle.rescatar(), false, 'CDP authoritative must not run DOM rescue');
assert.equal(observerCreates, 0, 'CDP authoritative startup must remain observer-free inside Vigilia');
cycle.dispose();

console.log('VIGILIA_CDP_AUTHORITY_OK');

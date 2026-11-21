import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = 'extensions/aihub/content-scripts/vigilia';
const turns = [];
const executions = [];
const memory = new Map();
const root = { dataset: {} };
const ctx = vm.createContext({
  globalThis: null, console, Date, Math, JSON, Object, Array, String, Number,
  Boolean, Error, SyntaxError, RegExp, Promise, Map, Set, WeakMap, WeakSet,
  setTimeout, clearTimeout, queueMicrotask,
  location: { pathname: '/c/replay-cycle' },
  document: { body: {}, documentElement: root },
});
ctx.globalThis = ctx;
for (const file of ['dom/lector/lector.js', 'dom/lector/validar.js', 'ciclo/ciclo.js']) {
  vm.runInContext(fs.readFileSync(`${ROOT}/${file}`, 'utf8'), ctx, { filename: file });
}

const turn = (id, text) => ({ id, textContent: text, childElementCount: 1, isConnected: true });
const driver = {
  id: 'fixture',
  turnosDelModelo: () => [...turns],
  idTurno: t => t?.id || null,
  zonaVisible: t => [{ textContent: t.textContent }],
  zonaEditor: () => [],
  desplegar: () => 0,
  raizTurnos: () => ({}),
  estaGenerando: () => false,
};
const memoria = {
  inciertos: () => [],
  estado: id => memory.get(id)?.estado || null,
  sePuedeEjecutar: id => !memory.has(id) || memory.get(id)?.estado === 'fallido',
  marcar(id, estado, extra = {}) { memory.set(id, { estado, ...extra }); return estado; },
};
const escritor = {
  multipartePendiente: () => null,
  continuarMultipart: async () => { throw new Error('replay no debe consumir multipart'); },
  enviarAlTerminar: async () => null,
  escribir: async () => true,
  dispose: () => {},
};
const cliente = {
  idPara(_hallazgo, { turno }) { return `req:${turno}`; },
  async ejecutar(hallazgo, { id }) {
    executions.push({ id, tool: hallazgo.tool, args: hallazgo.args });
    return { ok: true, kind: 'tool_result', feedback: `[tool:${hallazgo.tool} OK]` };
  },
  progreso: async () => ({ ok: true }),
  confirmarEntrega: async () => ({ ok: true }),
  incidencia: () => {},
};
const ciclo = ctx.__vigiliaCiclo.crear({
  driver,
  sensor: { crear: () => ({ dispose() {} }) },
  lector: ctx.__vigiliaLector.crear(driver),
  validar: ctx.__vigiliaValidar.validar,
  escritor,
  cliente,
  memoria,
  bitacora: { para: () => () => {}, guardar: () => {} },
  conversacion: () => '/c/replay-cycle',
});

const OLD = '```json\n{"tool":"read","args":{"path":"old.txt"}}\n```';
const NEW = '```json\n{"tool":"grep","args":{"pattern":"LATEST","path":"new.txt"}}\n```';
turns.push(turn('old', OLD), turn('wait1', 'waiting'), turn('new', NEW), turn('wait2', 'waiting'));
memory.set('req:new', { estado: 'entregado', tool: 'grep' });

const first = await ciclo.reprocesarUltimo();
assert.equal(first.ok, true, first.error || 'primer replay');
assert.equal(first.turno, 'new');
assert.equal(first.tool, 'grep');
assert.equal(executions.length, 1);
assert.equal(executions[0].tool, 'grep');
assert.equal(executions[0].args.pattern, 'LATEST');
assert.notEqual(executions[0].id, 'req:new', 'no reutiliza la identidad original ya procesada');
assert.equal(ciclo.ultimoTurno(), null, 'reprocesar no debe cambiar el último turno PROCESADO');

const second = await ciclo.reprocesarUltimo();
assert.equal(second.ok, true, second.error || 'segundo replay');
assert.equal(executions.length, 2, 'cada click secuencial ejecuta una sola vez');
assert.equal(executions[1].tool, 'grep');
assert.notEqual(executions[0].id, executions[1].id, 'cada replay manual usa requestId propio');
assert.equal(ciclo.ultimoTurno(), null, 'replays sucesivos no contaminan el estado de procesado');

console.log('VIGILIA_REPROCESS_CYCLE_OK');

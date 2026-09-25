import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(
  'extensions/aihub/background/vigilia-cdp-guard.js', 'utf8',
);

const backing = new Map();
const storage = {
  async get(keys) {
    return Object.fromEntries(keys.filter(key => backing.has(key)).map(key => [key, backing.get(key)]));
  },
  async set(value) {
    for (const [key, item] of Object.entries(value)) backing.set(key, item);
  },
};

const context = vm.createContext({
  globalThis: null, Map, Set, WeakMap, WeakSet,
  Date, String, Number, Boolean, Object, Array,
});
context.globalThis = context;
vm.runInContext(source, context, { filename: 'vigilia-cdp-guard.js' });
const api = context.VesperVigiliaCdpGuard;

const oldTool = {
  turnId: 'conversation:905',
  text: '```json\n{"tool":"read","args":{"path":"old.txt"}}\n```',
  hallazgo: { bruto: '{"tool":"read","args":{"path":"old.txt"}}' },
};
const baseline = { ...api.identity(oldTool), turnIds: ['conversation:903', 'conversation:905'] };

assert.equal(api.advanced(api.identity(oldTool), baseline), false,
  'Server is busy no puede convertir la última tool anterior en un turno nuevo');
assert.equal(api.advanced(api.identity({ ...oldTool, turnId: 'conversation:903' }), baseline), false,
  'un turno histórico remontado por la lista virtual tampoco es nuevo');
assert.equal(api.advanced(api.identity({ ...oldTool, turnId: 'conversation:906' }), baseline), true,
  'un id de turno nuevo sí arma el ciclo');
const explicitEmptyBaseline = { captured: true, turnId: '', turnIds: [], contentFingerprint: '' };
assert.equal(api.advanced(api.identity({ ...oldTool, turnId: 'conversation:first' }), explicitEmptyBaseline), true,
  'un baseline pre-submit explícitamente vacío debe aceptar el primer turno del asistente');
assert.equal(api.advanced(api.identity({
  ...oldTool,
  hallazgo: { bruto: '{"tool":"read","args":{"path":"new.txt"}}' },
}), baseline), true, 'un placeholder reutilizado que cambia de contenido sí arma el ciclo');
assert.equal(api.advanced(api.identity({ ...oldTool, turnId: 'conversation:906' }), baseline), true,
  'contenido idéntico con un turno nuevo sí debe procesarse de nuevo');
const baselineWithToolId = {
  ...api.identity({ ...oldTool, hallazgo: { ...oldTool.hallazgo, id: 'tool-a' } }),
  turnIds: ['conversation:905'],
};
assert.equal(api.advanced(api.identity({
  ...oldTool,
  hallazgo: { ...oldTool.hallazgo, id: 'tool-b' },
}), baselineWithToolId), true,
  'contenido idéntico con un toolId nuevo también debe procesarse');

const firstWorker = api.create({ storage });
assert.equal(await firstWorker.claim('vigilia-request-905'), true);
assert.equal(await firstWorker.claim('vigilia-request-905'), false,
  'el mismo watcher no puede consumir dos veces la misma tool');

const restartedWorker = api.create({ storage });
assert.equal(await restartedWorker.claim('vigilia-request-905'), false,
  'la deduplicación debe sobrevivir al reinicio del service worker');
assert.equal(await restartedWorker.claim('vigilia-request-906'), true,
  'una tool realmente nueva conserva su ejecución');

// DeepSeek virtualiza la conversación: un turno observado puede desaparecer
// durante el retry y reaparecer después. El censo debe recordar su ID aunque
// ya no esté montado en el DOM.
vm.runInContext(fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/lector.js', 'utf8',
), context, { filename: 'lector.js' });
const mounted = [{ id: 'conversation:905', textContent: 'old tool' }];
const driver = {
  turnosDelModelo: () => [...mounted],
  idTurno: turn => turn.id,
};
const census = context.__vigiliaLector.crearCenso(driver);
mounted.splice(0, mounted.length, { id: 'conversation:903', textContent: 'older turn' });
const marker = census.iniciarCiclo({ id: 'busy-retry' });
assert.equal(marker.ids.has('conversation:905'), true,
  'un turno desmontado debe seguir formando parte del baseline histórico');
assert.equal(marker.ids.has('conversation:903'), true);

console.log('VIGILIA_CDP_GUARD_OK');

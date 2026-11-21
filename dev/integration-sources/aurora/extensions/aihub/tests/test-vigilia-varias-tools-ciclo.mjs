import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = 'extensions/aihub/content-scripts/vigilia';
const FILES = [
  'dom/sensor/sensor.js', 'dom/lector/lector.js', 'dom/lector/validar.js',
  'dom/escritor/escritor.js', 'pi/cliente.js', 'pi/memoria.js',
  'ciclo/bitacora.js', 'ciclo/ciclo.js',
];

function turn(id, text) {
  return {
    id, textContent: text,
    getAttribute: key => (key === 'data-message-id' ? id : null),
    querySelector: () => null,
    querySelectorAll: selector => (selector === '.markdown'
      ? [{ textContent: text, closest: () => null }] : []),
  };
}

function montar() {
  const observers = new Set();
  const listeners = new Map();
  const turns = [];
  const composer = { innerText: '', focus() {} };
  const root = { isConnected: true };
  let generating = false;
  let sendReady = false;
  let uuid = 0;

  const button = {
    disabled: false, parentElement: root, clicks: 0,
    getAttribute: key => (key === 'data-testid'
      ? (generating ? 'stop-button' : 'send-button') : null),
    contains: target => target === button,
    click() { this.clicks++; },
  };

  const guardado = new Map();
  const storage = {
    getItem: key => (guardado.has(key) ? guardado.get(key) : null),
    setItem: (key, value) => guardado.set(key, value),
  };

  const ctx = vm.createContext({
    globalThis: null, console, Date, Math, JSON, Object, Array, String, Number,
    Boolean, Error, SyntaxError, RegExp, Promise, Map, Set, WeakMap, WeakSet,
    setTimeout, clearTimeout, queueMicrotask,
    crypto: { randomUUID: () => `tab-${++uuid}` },
    location: { hostname: 'chatgpt.com', pathname: '/c/varias-tools-test' },
    document: { body: root },
    addEventListener(type, cb) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(cb);
    },
    removeEventListener(type, cb) { listeners.get(type)?.delete(cb); },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe() { observers.add(this.cb); }
      disconnect() { observers.delete(this.cb); }
    },
  });
  ctx.globalThis = ctx;
  for (const file of FILES) {
    vm.runInContext(fs.readFileSync(`${ROOT}/${file}`, 'utf8'), ctx, { filename: file });
  }

  const driver = {
    id: 'chatgpt-varias-tools-test',
    nodoGeneracion: () => button,
    estaGenerando: () => generating,
    raizEstable: () => root,
    raizTurnos: () => root,
    atributosVigilados: ['data-testid'],
    turnosDelModelo: () => [...turns],
    idTurno: item => item.id,
    zonaVisible: item => item.querySelectorAll('.markdown'),
    zonaEditor: () => [],
    desplegar: () => 0,
    composer: () => composer,
    botonEnviar: () => (!generating && sendReady ? button : null),
    saltoDeLinea: '\r',
    maximoInline: 30_000,
    async insertar(_node, text) {
      composer.innerText = text;
      sendReady = true;
      return true;
    },
  };

  const lifecycle = phase => {
    for (const cb of listeners.get('message') || []) {
      cb({ source: null, data: {
        type: 'AURORA_PROVIDER_GENERATION', adapter: driver.id, phase,
        generationId: `provider-${Date.now()}`,
      } });
    }
  };
  const emit = () => [...observers].forEach(cb => cb([]));

  return {
    ctx, driver, turns, composer, storage, emit,
    start() { generating = true; sendReady = false; lifecycle('start'); emit(); },
    finish() { generating = false; lifecycle('end'); emit(); },
  };
}

const pagina = montar();
const pedidos = [];
const puente = {
  async pedir(msg) {
    pedidos.push(msg);
    if (msg.type === 'VIGILIA_PROGRESS' || msg.type === 'VIGILIA_ENTREGADO') {
      return { ok: true };
    }
    assert.equal(msg.type, 'VIGILIA_EJECUTAR');
    assert.equal(msg.tool, undefined, 'varias tools viajan como lista, sin tool contenedora');
    assert.deepEqual(JSON.parse(JSON.stringify(msg.rejected)), []);
    assert.deepEqual(JSON.parse(JSON.stringify(msg.tools)), [
      { id: 'cwd', tool: 'bash', args: { command: 'pwd' } },
      { id: 'doc', tool: 'read', args: { path: 'README.md' } },
    ]);
    return {
      ok: true,
      kind: 'tool_result',
      feedback: '[tools · 2]\n--- cwd · bash ---\n/home/test\n--- doc · read ---\n# Aurora\n\n[Aurora: continue the original task.]',
    };
  },
};

pagina.ctx.__vigiliaCiclo.crear({
  driver: pagina.driver,
  sensor: pagina.ctx.__vigiliaSensor,
  lector: pagina.ctx.__vigiliaLector.crear(pagina.driver),
  validar: pagina.ctx.__vigiliaValidar.validar,
  escritor: await pagina.ctx.__vigiliaEscritor.crear(pagina.driver),
  cliente: pagina.ctx.__vigiliaCliente.crear(puente),
  memoria: pagina.ctx.__vigiliaMemoria.crear({ almacen: pagina.storage }),
  bitacora: pagina.ctx.__vigiliaBitacora.crear({ almacen: pagina.storage }),
  conversacion: () => '/c/varias-tools-test',
});

const VARIAS = '```json\n' + [
  { id: 'cwd', tool: 'bash', args: { command: 'pwd' } },
  { id: 'doc', tool: 'read', args: { path: 'README.md' } },
].map(item => JSON.stringify(item)).join('\n') + '\n```';

pagina.start();
pagina.turns.push(turn('turn-varias-1', VARIAS));
pagina.emit();
pagina.finish();
for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));

const ejecuciones = pedidos.filter(msg => msg.type === 'VIGILIA_EJECUTAR');
assert.equal(ejecuciones.length, 1, 'varias tools visibles cruzan el ciclo como una sola operación');
assert.match(pagina.composer.innerText, /^\[tools · 2\]/);
assert.equal((pagina.composer.innerText.match(/\[tools · 2\]/g) || []).length, 1,
  'el resultado agregado se entrega una sola vez');
assert.match(pagina.composer.innerText, /--- cwd · bash ---/);
assert.match(pagina.composer.innerText, /--- doc · read ---/);

// Una cancelación explícita es terminal: el mismo bloque visible no puede relanzarse.
{
  const paginaCancel = montar();
  const pedidosCancel = [];
  const memoriaCancel = paginaCancel.ctx.__vigiliaMemoria.crear({ almacen: paginaCancel.storage });
  const puenteCancel = {
    async pedir(msg) {
      pedidosCancel.push(msg);
      if (msg.type === 'VIGILIA_PROGRESS' || msg.type === 'VIGILIA_ENTREGADO') return { ok: true };
      assert.equal(msg.type, 'VIGILIA_EJECUTAR');
      return {
        ok: false,
        kind: 'cancelled',
        error: 'cancelled_by_control_center',
        feedback: '[tool:tools ERROR · cancelled]\ncancelled_by_control_center',
      };
    },
  };
  const clienteCancel = paginaCancel.ctx.__vigiliaCliente.crear(puenteCancel);
  paginaCancel.ctx.__vigiliaCiclo.crear({
    driver: paginaCancel.driver,
    sensor: paginaCancel.ctx.__vigiliaSensor,
    lector: paginaCancel.ctx.__vigiliaLector.crear(paginaCancel.driver),
    validar: paginaCancel.ctx.__vigiliaValidar.validar,
    escritor: await paginaCancel.ctx.__vigiliaEscritor.crear(paginaCancel.driver),
    cliente: clienteCancel,
    memoria: memoriaCancel,
    bitacora: paginaCancel.ctx.__vigiliaBitacora.crear({ almacen: paginaCancel.storage }),
    conversacion: () => '/c/varias-tools-cancel-test',
  });

  paginaCancel.start();
  paginaCancel.turns.push(turn('turn-varias-cancel-1', VARIAS));
  paginaCancel.emit();
  paginaCancel.finish();
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));

  const ejecucionesCancel = pedidosCancel.filter(msg => msg.type === 'VIGILIA_EJECUTAR');
  assert.equal(ejecucionesCancel.length, 1);
  const cancelId = ejecucionesCancel[0].id;
  assert.equal(memoriaCancel.estado(cancelId), 'cancelado',
    'una cancelación del Control Center debe persistir como estado terminal');
  assert.equal(memoriaCancel.sePuedeEjecutar(cancelId), false,
    'el mismo requestId cancelado no debe relanzarse al volver a escanear el bloque visible');
}

// Regresión: hacer scroll en una lista virtual no convierte una tool histórica
// remontada en una solicitud nueva. El rescate sólo puede completar el último
// turno observado por un ciclo real (materialización tardía del mismo turno).
{
  const paginaScroll = montar();
  const pedidosScroll = [];
  const puenteScroll = {
    async pedir(msg) {
      pedidosScroll.push(msg);
      if (msg.type === 'VIGILIA_PROGRESS' || msg.type === 'VIGILIA_ENTREGADO') return { ok: true };
      assert.equal(msg.type, 'VIGILIA_EJECUTAR');
      return { ok: true, kind: 'tool_result', feedback: '[tool:tools OK]\nscroll-safe' };
    },
  };
  paginaScroll.ctx.__vigiliaCiclo.crear({
    driver: paginaScroll.driver,
    sensor: paginaScroll.ctx.__vigiliaSensor,
    lector: paginaScroll.ctx.__vigiliaLector.crear(paginaScroll.driver),
    validar: paginaScroll.ctx.__vigiliaValidar.validar,
    escritor: await paginaScroll.ctx.__vigiliaEscritor.crear(paginaScroll.driver),
    cliente: paginaScroll.ctx.__vigiliaCliente.crear(puenteScroll),
    memoria: paginaScroll.ctx.__vigiliaMemoria.crear({ almacen: paginaScroll.storage }),
    bitacora: paginaScroll.ctx.__vigiliaBitacora.crear({ almacen: paginaScroll.storage }),
    conversacion: () => '/c/scroll-regression',
  });

  paginaScroll.start();
  paginaScroll.turns.push(turn('turn-current-final', 'Trabajo terminado.'));
  paginaScroll.emit();
  paginaScroll.finish();
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));

  // DeepSeek desmonta el final actual y remonta un bloque antiguo al subir.
  paginaScroll.turns.splice(0, paginaScroll.turns.length,
    turn('turn-historical-tool', VARIAS));
  paginaScroll.emit();
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(pedidosScroll.filter(msg => msg.type === 'VIGILIA_EJECUTAR').length, 0,
    'un turno histórico remontado por scroll jamás debe ejecutar una tool');

  // El mismo turno recién terminado sí puede crecer tarde y ser rescatado.
  await new Promise(resolve => setTimeout(resolve, 850));
  paginaScroll.turns.splice(0, paginaScroll.turns.length,
    turn('turn-current-final', VARIAS));
  paginaScroll.emit();
  for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(pedidosScroll.filter(msg => msg.type === 'VIGILIA_EJECUTAR').length, 1,
    'la materialización tardía del último turno generado debe conservar el rescate');
}

// Un JSON de sola lectura sin cerrar se auto-completa y se ejecuta, pero el
// modelo TIENE que enterarse: si el resultado llega sin aviso cree que su JSON
// estaba bien y repite el error toda la sesión.
{
  const paginaFix = montar();
  const pedidosFix = [];
  const puenteFix = {
    async pedir(msg) {
      pedidosFix.push(msg);
      if (msg.type === 'VIGILIA_PROGRESS' || msg.type === 'VIGILIA_ENTREGADO') return { ok: true };
      assert.equal(msg.tool, 'grep', 'debe ejecutarse la tool reparada');
      assert.equal(msg.args.pattern, 'GetAvailableTankReinforcements');
      return { ok: true, kind: 'tool_result', feedback: '[tool:grep OK]\n3 matches' };
    },
  };
  paginaFix.ctx.__vigiliaCiclo.crear({
    driver: paginaFix.driver,
    sensor: paginaFix.ctx.__vigiliaSensor,
    lector: paginaFix.ctx.__vigiliaLector.crear(paginaFix.driver),
    validar: paginaFix.ctx.__vigiliaValidar.validar,
    escritor: await paginaFix.ctx.__vigiliaEscritor.crear(paginaFix.driver),
    cliente: paginaFix.ctx.__vigiliaCliente.crear(puenteFix),
    memoria: paginaFix.ctx.__vigiliaMemoria.crear({ almacen: paginaFix.storage }),
    bitacora: paginaFix.ctx.__vigiliaBitacora.crear({ almacen: paginaFix.storage }),
    conversacion: () => '/c/autofix-test',
  });

  // Le falta el "}" final, igual que el caso real de DeepSeek.
  const SIN_CERRAR = '{"tool":"grep","args":{"pattern":"GetAvailableTankReinforcements","path":"/x.sp"}';
  assert.throws(() => JSON.parse(SIN_CERRAR), 'el fixture debe estar realmente roto');

  paginaFix.start();
  paginaFix.turns.push(turn('turn-autofix', `\`\`\`json\n${SIN_CERRAR}\n\`\`\``));
  paginaFix.emit();
  paginaFix.finish();
  for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 0));

  assert.equal(pedidosFix.filter(m => m.type === 'VIGILIA_EJECUTAR').length, 1,
    'la tool de lectura auto-cerrada debe ejecutarse');
  assert.match(paginaFix.composer.innerText, /^\[tool-request FIXED\]/,
    'el aviso de reparación debe encabezar lo que se le entrega al modelo');
  assert.match(paginaFix.composer.innerText, /missing closing delimiter\(s\) "\}"/);
  assert.match(paginaFix.composer.innerText, /original payload unchanged/);
  assert.match(paginaFix.composer.innerText, /\[tool:grep OK\]/,
    'el resultado real de la tool sigue llegando después del aviso');
}

console.log('VIGILIA_VARIAS_TOOLS_CICLO_OK');

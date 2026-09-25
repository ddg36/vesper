import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync('extensions/aihub/content-scripts/vigilia/circuito.js', 'utf8');

function nuevoMundo({ heap = 100 } = {}) {
  let heapMB = heap;
  const timers = [];
  const g = {
    console: { error() {} },
    performance: { memory: { get usedJSHeapSize() { return heapMB * 1048576; } } },
    setInterval: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearInterval: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    setHeap(mb) { heapMB = mb; },
    tickInterval() { for (const t of [...timers]) t.fn(); },
  };
  g.globalThis = g;
  vm.createContext(g);
  vm.runInContext(src, g);
  return g;
}

// 1. Ráfaga síncrona de ticks → dispara sin esperar al intervalo.
{
  const g = nuevoMundo();
  let disposed = false;
  g.__vesperCircuito.registrar(() => { disposed = true; });
  for (let i = 0; i < 20000; i++) g.__vesperCircuito.tick();
  assert.equal(g.__vesperCircuito.abierto, true, 'una ráfaga síncrona de 20k ticks debe abrir el circuito');
  assert.equal(disposed, true, 'al abrir debe llamar a los limpiadores registrados');
  assert.match(String(g.__vesperCircuitoDisparado), /rafaga|ritmo/);
}

// 2. Ritmo sostenido por ventana → dispara en el sample.
{
  const g = nuevoMundo();
  for (let i = 0; i < 5000; i++) g.__vesperCircuito.tick();  // < ráfaga, > tope de ventana
  assert.equal(g.__vesperCircuito.abierto, false, 'todavía no: falta el sample del intervalo');
  g.tickInterval();
  assert.equal(g.__vesperCircuito.abierto, true, '5000 ops en una ventana debe abrir el circuito en el sample');
}

// 3. Salto de heap → dispara.
{
  const g = nuevoMundo({ heap: 200 });
  g.tickInterval();            // fija heapPrev = 200
  g.setHeap(1500);            // +1300 MB en una ventana
  g.tickInterval();
  assert.equal(g.__vesperCircuito.abierto, true, 'un salto de heap de 1300MB/ventana debe abrir el circuito');
  assert.match(String(g.__vesperCircuitoDisparado), /heap/);
}

// 4. Uso normal → nunca dispara.
{
  const g = nuevoMundo({ heap: 300 });
  for (let v = 0; v < 100; v++) {
    for (let i = 0; i < 20; i++) g.__vesperCircuito.tick();  // 20 ops/ventana, normal
    g.setHeap(300 + v);                                       // +1 MB/ventana
    g.tickInterval();
  }
  assert.equal(g.__vesperCircuito.abierto, false, 'uso normal (20 ops/ventana, heap plano) no debe abrir el circuito');
}

console.log('CIRCUITO_OK');

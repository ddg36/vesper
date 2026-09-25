(() => {
  'use strict';
  // Interruptor de emergencia. Si un módulo de Vesper entra en un bucle (guerra
  // de foco, guerra de host, flood de postMessage), esto lo detecta en <1s y
  // desmonta TODO Vesper en esa página antes de que la RAM del navegador se
  // vaya a 32 GB + swap. Corre en MAIN y en ISOLATED (una instancia por mundo).
  if (globalThis.__vesperCircuito) return;

  const VENTANA_MS = 500;
  const TOPE_OPS = 4000;        // ops de Vesper por ventana → sostenido = bucle
  const TOPE_HEAP_MB = 2600;    // heap absoluto que el uso normal nunca alcanza
  const SALTO_HEAP_MB = 700;    // crecimiento por ventana → fuga desbocada

  let disparado = false;
  let ops = 0;
  let heapPrev = 0;
  const limpiadores = new Set();

  const heapMB = () => {
    try { return (performance.memory && performance.memory.usedJSHeapSize || 0) / 1048576; }
    catch (_) { return 0; }
  };

  function disparar(motivo) {
    if (disparado) return;
    disparado = true;
    globalThis.__vesperCircuitoDisparado = motivo;
    try {
      console.error('%c[Vesper] CIRCUITO ABIERTO — se desmonta Vesper en esta página. Motivo: '
        + motivo + '. Recargá la pestaña para reactivarlo.', 'color:#f87171;font-weight:bold');
    } catch (_) {}
    try { clearInterval(reloj); } catch (_) {}
    for (const fn of limpiadores) { try { fn(); } catch (_) {} }
    for (const clave of [
      '__vesperSteeringControl', '__vesperVigiliaProgress',
      '__vigilia', '__vesperProviderLifecycle', '__vigiliaPuenteDispose',
    ]) {
      try {
        const g = globalThis[clave];
        if (typeof g === 'function') g('circuito');
        else if (g && typeof g.dispose === 'function') g.dispose('circuito');
      } catch (_) {}
    }
  }

  const reloj = setInterval(() => {
    if (disparado) return;
    if (ops > TOPE_OPS) { const n = ops; ops = 0; return disparar(`ritmo ${n} ops/${VENTANA_MS}ms`); }
    ops = 0;
    const h = heapMB();
    if (!h) return;
    if (h > TOPE_HEAP_MB) return disparar(`heap ${h | 0} MB`);
    // performance.memory viene con cuantización/throttle en Chrome; el salto es
    // solo un respaldo lento — el trip rápido real es el contador de ops.
    if (heapPrev && h - heapPrev > SALTO_HEAP_MB) return disparar(`heap +${(h - heapPrev) | 0} MB/${VENTANA_MS}ms`);
    heapPrev = h;
  }, VENTANA_MS);
  try { reloj.unref?.(); } catch (_) {}

  globalThis.__vesperCircuito = Object.freeze({
    // Llamar desde los bucles calientes de Vesper (ensure/bootstrap/observers/foco).
    tick() { if (!disparado && ++ops > TOPE_OPS * 4) disparar(`rafaga sincrona ${ops}`); },
    registrar(fn) { if (typeof fn === 'function' && !disparado) limpiadores.add(fn); },
    get abierto() { return disparado; },
    disparar,
  });
})();

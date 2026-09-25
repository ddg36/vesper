void (async () => {
  'use strict';

  // MAIN puede materializarse antes que el puente ISOLATED durante una
  // reinyección o al restaurar una pestaña. El ciclo rescata tools apenas
  // nace; arrancarlo sin transporte haría que la primera petición se pierda
  // y quede marcada como "ejecutando". Verifica el puente antes del rescate.
  const puente = globalThis.__vigiliaPuente?.crearMain?.();
  const puenteListo = await puente?.vivo?.();
  if (!puenteListo) {
    document.documentElement.dataset.vesperVigiliaMain = 'bridge_unavailable';
    console.warn('[vigilia] no arrancó: puente ISOLATED no disponible');
    return;
  }

  const r = await globalThis.__vigiliaArranque?.arrancar({
    almacen: typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  });

  if (r?.ok) {
    document.documentElement.dataset.vesperVigiliaMain = `ready:${r.driver}`;
    console.log(`%c[vigilia] andando · ${r.driver}`, 'color:#4ade80;font-weight:bold');
    console.log('  __vigilia.log()  para ver el recorrido');
  } else {
    console.warn('[vigilia] no arrancó:', r?.error);
  }
})();

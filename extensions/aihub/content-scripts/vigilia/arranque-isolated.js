(() => {
  'use strict';

  const r = globalThis.__vigiliaPuente?.instalarIsolated();
  if (r?.instalado) {
    console.log('%c[vigilia] puente listo', 'color:#4ade80');
  } else {
    console.log('[vigilia] puente no instalado:', r?.motivo);
  }
})();

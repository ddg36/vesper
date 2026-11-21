(() => {
  'use strict';

  const CLAVE = 'vigilia-bitacora-v1';
  const MAXIMO = 400;
  const CORTE_TEXTO = 120;

  function acotar(valor) {
    if (valor == null) return valor;
    if (typeof valor === 'string') {
      return valor.length > CORTE_TEXTO
        ? valor.slice(0, CORTE_TEXTO) + `…(+${valor.length - CORTE_TEXTO})`
        : valor;
    }
    if (typeof valor !== 'object') return valor;
    if (Array.isArray(valor)) return `[${valor.length} elementos]`;
    const salida = {};
    for (const [k, v] of Object.entries(valor)) {
      if (typeof v === 'object' && v !== null) { salida[k] = '{…}'; continue; }
      salida[k] = acotar(v);
    }
    return salida;
  }

  function crearBitacora({ almacen = null, ahora = () => Date.now() } = {}) {
    const guardado = almacen
      || (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
    const inicio = ahora();
    const entradas = [];
    let volcadoPendiente = false;

    const volcar = () => {
      volcadoPendiente = false;
      if (!guardado) return;
      try {
        guardado.setItem(CLAVE, JSON.stringify(entradas.slice(-MAXIMO)));
      } catch (_) {
      }
    };

    function anotar(pieza, evento, datos = {}) {
      const fila = { ms: ahora() - inicio, pieza, evento };
      for (const [k, v] of Object.entries(datos)) fila[k] = acotar(v);
      entradas.push(fila);
      if (entradas.length > MAXIMO) entradas.splice(0, entradas.length - MAXIMO);
      volcadoPendiente = true;
      return fila;
    }

    return {
      anotar,
      para: pieza => (evento, datos) => anotar(pieza, evento, datos),

      guardar: volcar,
      hayPendiente: () => volcadoPendiente,

      todo: () => entradas.slice(),
      de: pieza => entradas.filter(e => e.pieza === pieza),
      cerca: (evento, margen = 5) => {
        const i = entradas.findIndex(e => e.evento === evento);
        if (i < 0) return [];
        return entradas.slice(Math.max(0, i - margen), i + margen + 1);
      },
      limpiar() { entradas.length = 0; volcar(); },

      resumen() {
        return entradas.map(e => {
          const extra = Object.entries(e)
            .filter(([k]) => !['ms', 'pieza', 'evento'].includes(k))
            .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
            .join(' ');
          return `${String(e.ms).padStart(7)}ms ${e.pieza.padEnd(9)} ${e.evento}${extra ? '  ' + extra : ''}`;
        }).join('\n');
      },
    };
  }

  globalThis.__vigiliaBitacora = { crear: crearBitacora, CLAVE, MAXIMO, CORTE_TEXTO, acotar };
})();

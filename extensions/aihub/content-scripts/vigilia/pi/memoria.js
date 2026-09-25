(() => {
  'use strict';

  const CLAVE = 'vigilia-memoria-v1';
  const MAXIMO = 200;
  const VENCE_MS = 24 * 60 * 60 * 1000;


  function crearMemoria({ almacen = null } = {}) {
    const guardado = almacen || (typeof sessionStorage !== 'undefined' ? sessionStorage : null);

    let entradas = new Map();

    const leer = () => {
      if (!guardado) return;
      try {
        const crudo = JSON.parse(guardado.getItem(CLAVE) || '[]');
        const ahora = Date.now();
        entradas = new Map(
          crudo
            .filter(e => e && e.id && (ahora - (e.en || 0)) < VENCE_MS)
            .map(e => [e.id, e]));
      } catch (_) { entradas = new Map(); }
    };

    const escribir = () => {
      if (!guardado) return;
      try {
        const lista = [...entradas.values()]
          .sort((a, b) => b.en - a.en)
          .slice(0, MAXIMO);
        entradas = new Map(lista.map(e => [e.id, e]));
        guardado.setItem(CLAVE, JSON.stringify(lista));
      } catch (_) {
      }
    };

    leer();

    return {
      estado(id) { return entradas.get(id)?.estado || null; },

      sePuedeEjecutar(id) {
        const e = entradas.get(id);
        if (!e) return true;
        return e.estado === 'fallido';
      },

      marcar(id, estado, extra = {}) {
        entradas.set(id, { id, estado, en: Date.now(), ...extra });
        escribir();
        return estado;
      },

      inciertos() {
        return [...entradas.values()].filter(e => e.estado === 'ejecutando');
      },

      olvidar(id) { entradas.delete(id); escribir(); },
      limpiar() { entradas.clear(); escribir(); },
      todo() { return [...entradas.values()]; },
    };
  }

  globalThis.__vigiliaMemoria = { crear: crearMemoria, CLAVE, MAXIMO, VENCE_MS };
})();

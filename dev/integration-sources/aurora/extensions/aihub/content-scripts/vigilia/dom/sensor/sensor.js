(() => {
  'use strict';

  function crearSensor(driver, { alEmpezar, alTerminar, alCancelar, alIgnorar, alQuieto } = {}) {
    if (!driver?.nodoGeneracion) {
      throw new Error('el driver debe declarar nodoGeneracion()');
    }

    let generando = Boolean(driver.estaGenerando());
    let armado = false;
    let secuenciaCiclo = 0;
    let cicloActivo = null;
    let ancla = null;
    let observador = null;
    let dispuesto = false;
    let scheduled = false;
    let lastCheck = 0;
    let delayTimer = null;

    const scheduleEvaluation = () => {
      if (dispuesto || scheduled) return;
      scheduled = true;
      const delay = Math.max(0, 120 - (Date.now() - lastCheck));
      delayTimer = setTimeout(() => {
        delayTimer = null;
        scheduled = false;
        if (dispuesto) return;
        lastCheck = Date.now();
        reanclar();
        evaluar();
      }, delay);
    };

    const evaluar = () => {
      if (dispuesto) return;
      const ahora = Boolean(driver.estaGenerando());
      if (ahora === generando) {
        if (!ahora) alQuieto?.();
        return;
      }
      generando = ahora;

      if (ahora) {
        armado = true;
        cicloActivo = { id: `g${++secuenciaCiclo}`, iniciadoEn: Date.now(), proveedorId: null };
        alEmpezar?.(cicloActivo);
        return;
      }
      if (!armado) {
        alIgnorar?.({ motivo: 'sin entrada previa' });
        return;
      }
      armado = false;
      const ciclo = cicloActivo || {};
      cicloActivo = null;
      alTerminar?.(driver, ciclo, {});
    };

    const cancelarPorUsuario = event => {
      if (dispuesto || !armado || event?.isTrusted !== true) return;
      const stop = driver.nodoGeneracion();
      const objetivo = event.target;
      if (!stop || (objetivo !== stop && !stop.contains?.(objetivo))) return;
      armado = false;
      generando = false;
      const ciclo = cicloActivo || {};
      cicloActivo = null;
      alCancelar?.(driver, ciclo, {
        estado: 'USER_CANCELLED',
        motivo: 'stop manual del usuario',
      });
    };

    const reanclar = () => {
      const padre = driver.nodoGeneracion()?.parentElement;
      if (!padre || padre === ancla || padre.isConnected === false) return;
      ancla = padre;
      observador.observe(ancla, {
        childList: true, subtree: true,
        attributes: true, attributeFilter: driver.atributosVigilados || ['data-testid'],
      });
    };

    observador = new MutationObserver(scheduleEvaluation);

    observador.observe(document.documentElement, {
      childList: true, subtree: true,
      attributes: true, attributeFilter: driver.atributosVigilados || ['data-testid'],
    });
    reanclar();

    globalThis.addEventListener?.('click', cancelarPorUsuario, true);

    return {
      generando: () => armado,
      armado: () => armado,
      desarmar(motivo) {
        armado = false;
        cicloActivo = null;
        return motivo || 'desarmado';
      },
      dispose() {
        dispuesto = true;
        try { observador.disconnect(); } catch (_) {}
        if (delayTimer !== null) clearTimeout(delayTimer);
        scheduled = false;
        try { globalThis.removeEventListener?.('click', cancelarPorUsuario, true); } catch (_) {}
        armado = false;
        cicloActivo = null;
      },
    };
  }

  globalThis.__vigiliaSensor = { crear: crearSensor };
})();

(() => {
  'use strict';
  // Aligerador de RAM (método C del docs/ram-plan.md). Pone content-visibility:auto
  // en los turnos viejos del asistente → el browser tira layout+paint+capa de lo
  // que está fuera del viewport, sin sacar el DOM. Los últimos MANTENER turnos y
  // el composer quedan intactos (el relay mira visibilidad ahí). Se enciende/apaga
  // desde Ajustes → Rendimiento; el estado llega por dataset + postMessage.
  if (globalThis.__vesperAligerador) { globalThis.__vesperAligerador.reevaluar?.(); return; }

  const MANTENER = 6;
  const HINT = 'auto 600px';
  let activo = false;
  let observer = null;
  let pendiente = 0;

  const flagOn = () => document.documentElement?.dataset?.vesperRamAligerador === '1';
  const driver = () => { try { return globalThis.__vigiliaContrato?.driverDe?.(location) || null; } catch (_) { return null; } };

  function turnos() {
    const d = driver();
    let lista = [];
    try { lista = d?.turnosDelModelo?.() || []; } catch (_) { lista = []; }
    return Array.isArray(lista) ? lista.filter(el => el && el.nodeType === 1 && el.isConnected) : [];
  }

  function aplicar() {
    globalThis.__vesperCircuito?.tick();
    const lista = turnos();
    if (!lista.length) return;
    const corte = Math.max(0, lista.length - MANTENER);
    for (let i = 0; i < lista.length; i += 1) {
      const el = lista[i];
      if (i < corte) {
        if (el.dataset.vesperCv !== '1') {
          el.style.contentVisibility = 'auto';
          el.style.containIntrinsicSize = HINT;
          el.dataset.vesperCv = '1';
        }
      } else if (el.dataset.vesperCv === '1') {
        restaurarUno(el);
      }
    }
  }

  function restaurarUno(el) {
    try {
      el.style.contentVisibility = '';
      el.style.containIntrinsicSize = '';
      delete el.dataset.vesperCv;
    } catch (_) {}
  }

  function restaurarTodo() {
    for (const el of document.querySelectorAll('[data-vesper-cv="1"]')) restaurarUno(el);
  }

  function schedule() {
    if (!activo || pendiente) return;
    pendiente = setTimeout(() => { pendiente = 0; if (activo) aplicar(); }, 400);
  }

  function encender() {
    if (activo) { aplicar(); return; }
    activo = true;
    const raiz = driver()?.raizTurnos?.() || document.body;
    if (raiz && typeof MutationObserver === 'function') {
      observer = new MutationObserver(schedule);
      observer.observe(raiz, { childList: true, subtree: true });
    }
    aplicar();
  }

  function apagar() {
    activo = false;
    try { observer?.disconnect(); } catch (_) {}
    observer = null;
    clearTimeout(pendiente); pendiente = 0;
    restaurarTodo();
  }

  function reevaluar() {
    if (flagOn()) encender(); else apagar();
  }

  const onMensaje = event => {
    if (event.source !== window) return;
    if (event.data?.type === 'VESPER_ADDONS_APPLIED') reevaluar();
  };
  window.addEventListener('message', onMensaje);

  globalThis.__vesperAligerador = {
    reevaluar,
    dispose() {
      window.removeEventListener('message', onMensaje);
      apagar();
      globalThis.__vesperAligerador = null;
    },
    get activo() { return activo; },
  };
  globalThis.__vesperCircuito?.registrar(() => globalThis.__vesperAligerador?.dispose());
  reevaluar();
})();

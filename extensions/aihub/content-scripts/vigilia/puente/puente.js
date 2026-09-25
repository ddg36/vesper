(() => {
  'use strict';

  function crearPuenteMain({ esperaMs = 16 * 60 * 1000 } = {}) {
    let contador = 0;

    function pedir(mensaje, espera = esperaMs) {
      return new Promise((resolve, reject) => {
        const id = 'vigilia-' + Date.now().toString(36) + '-' + (++contador);

        const alResponder = evento => {
          const dato = evento.data;
          if (!dato || dato.tipo !== 'VIGILIA_RESPUESTA' || dato.id !== id) return;
          window.removeEventListener('message', alResponder);
          clearTimeout(reloj);
          resolve(dato.respuesta);
        };

        const reloj = setTimeout(() => {
          window.removeEventListener('message', alResponder);
          reject(new Error(`sin respuesta del puente tras ${espera} ms`));
        }, espera + 2000);

        window.addEventListener('message', alResponder);
        window.postMessage({ tipo: 'VIGILIA_PEDIDO', id, mensaje, esperaMs: espera }, '*');
      });
    }

    async function vivo() {
      try {
        const r = await pedir({ type: 'VIGILIA_PING' }, 5000);
        return r?.ok === true;
      } catch (_) { return false; }
    }

    return { pedir, vivo };
  }

  function instalarPuenteIsolated() {
    if (typeof chrome === 'undefined' || !chrome.runtime
        || typeof chrome.runtime.sendMessage !== 'function') {
      return { instalado: false, motivo: 'este contexto no tiene chrome.runtime' };
    }
    if (globalThis.__vigiliaPuenteIsolated) {
      return { instalado: false, motivo: 'ya estaba' };
    }

    const alPedido = evento => {
      const dato = evento.data;
      if (!dato || dato.tipo !== 'VIGILIA_PEDIDO') return;
      const { id, mensaje, esperaMs } = dato;

      if (!chrome.runtime?.id) return;

      let resuelto = false;
      const responder = respuesta => {
        if (resuelto) return;
        resuelto = true;
        window.postMessage({ tipo: 'VIGILIA_RESPUESTA', id, respuesta }, '*');
      };

      if (mensaje?.type === 'VIGILIA_PING' || mensaje?.tipo === 'VIGILIA_PING') { responder({ ok: true }); return; }

      const reloj = setTimeout(
        () => responder({ ok: false, error: `sin respuesta del ejecutor tras ${esperaMs} ms` }),
        Number(esperaMs) || 60000);

      try {
        chrome.runtime.sendMessage(mensaje, respuesta => {
          clearTimeout(reloj);
          if (chrome.runtime.lastError) {
            responder({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            responder(respuesta);
          }
        });
      } catch (error) {
        clearTimeout(reloj);
      }
    };

    window.addEventListener('message', alPedido);
    globalThis.__vigiliaPuenteIsolated = true;
    globalThis.__vigiliaPuenteDispose = () => {
      window.removeEventListener('message', alPedido);
      globalThis.__vigiliaPuenteIsolated = false;
    };
    return { instalado: true };
  }

  globalThis.__vigiliaPuente = { crearMain: crearPuenteMain, instalarIsolated: instalarPuenteIsolated };
})();

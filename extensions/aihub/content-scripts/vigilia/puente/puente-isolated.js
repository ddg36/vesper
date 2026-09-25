(() => {
  'use strict';
  const BRIDGE_VERSION = 3;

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
    if (globalThis.__vigiliaPuenteIsolated
        && Number(globalThis.__vigiliaPuenteIsolatedVersion || 0) >= BRIDGE_VERSION) {
      return { instalado: false, motivo: 'ya estaba' };
    }
    // Tras chrome.runtime.reload() el mundo ISOLATED puede conservar flags y
    // listeners de la extensión anterior. Parecen sanos al probe, pero su
    // sendMessage termina en "message port closed". Desmontarlos antes de
    // instalar la versión actual evita ese falso positivo sin navegar la tab.
    if (globalThis.__vigiliaPuenteIsolated) {
      try { globalThis.__vigiliaPuenteDispose?.(); } catch (_) {}
    }

    // El background conserva la ejecución de Vesper Tools. Esta copia local
    // sólo refleja su ciclo visual hacia el relay del iframe: en sidepanel el
    // runtime no siempre dispone de sender.tab y, por tanto, no puede volver a
    // dirigir el progreso al frame que originó la solicitud.
    const reflejarProgreso = (mensaje, phase, detail = {}) => {
      globalThis.__vesperCircuito?.tick();
      const requestId = String(mensaje?.id || mensaje?.requestId || '');
      if (!requestId) return;
      const origin = mensaje?.origen || {};
      try {
        window.postMessage({
          type: 'VESPER_VIGILIA_PROGRESS_EVENT',
          payload: {
            type: 'VESPER_AGENTIC_PROGRESS', requestId, phase,
            toolName: mensaje?.tool || detail.tool || 'tool',
            args: mensaje?.args && typeof mensaje.args === 'object' ? mensaje.args : {},
            origin, update: detail.update || '', detail, ts: Date.now(),
          },
        }, '*');
      } catch (_) {}
    };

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

      if (mensaje?.type === 'VIGILIA_EJECUTAR') reflejarProgreso(mensaje, 'captured');
      else if (mensaje?.type === 'VIGILIA_PROGRESS') {
        reflejarProgreso(mensaje, mensaje.phase || 'executing', mensaje.detail || {});
      }

      const reloj = setTimeout(
        () => responder({ ok: false, error: `sin respuesta del ejecutor tras ${esperaMs} ms` }),
        Number(esperaMs) || 60000);

      try {
        chrome.runtime.sendMessage(mensaje, respuesta => {
          clearTimeout(reloj);
          if (chrome.runtime.lastError) {
            if (mensaje?.type === 'VIGILIA_EJECUTAR') {
              reflejarProgreso(mensaje, 'error', { update: chrome.runtime.lastError.message });
            }
            responder({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            if (mensaje?.type === 'VIGILIA_EJECUTAR') {
              const fallo = respuesta?.ok === false || respuesta?.kind === 'tool_error';
              reflejarProgreso(mensaje, fallo ? 'error' : 'completed', {
                update: String(respuesta?.error || respuesta?.output || respuesta?.feedback || '').slice(0, 1800),
              });
            }
            responder(respuesta);
          }
        });
      } catch (error) {
        clearTimeout(reloj);
        if (mensaje?.type === 'VIGILIA_EJECUTAR') {
          reflejarProgreso(mensaje, 'error', { update: error?.message || String(error) });
        }
        responder({ ok: false, error: error?.message || String(error) });
      }
    };

    const alRuntime = (mensaje, _sender, sendResponse) => {
      if (mensaje?.type !== 'VIGILIA_STEERING_MODE') return false;
      const nonce = `steering-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const alAck = evento => {
        const data = evento?.data;
        if (data?.type !== 'VESPER_VIGILIA_STEERING_ACK' || data.nonce !== nonce) return;
        window.removeEventListener('message', alAck);
        sendResponse({ ok: data.ok === true, mode: data.mode });
      };
      window.addEventListener('message', alAck);
      window.postMessage({ type: 'VESPER_VIGILIA_STEERING', nonce, mode: mensaje.mode }, '*');
      return true;
    };

    window.addEventListener('message', alPedido);
    chrome.runtime.onMessage.addListener(alRuntime);
    globalThis.__vigiliaPuenteIsolated = true;
    globalThis.__vigiliaPuenteIsolatedVersion = BRIDGE_VERSION;
    globalThis.__vigiliaPuenteDispose = () => {
      window.removeEventListener('message', alPedido);
      try { chrome.runtime.onMessage.removeListener(alRuntime); } catch (_) {}
      globalThis.__vigiliaPuenteIsolated = false;
      globalThis.__vigiliaPuenteIsolatedVersion = 0;
    };
    return { instalado: true };
  }

  globalThis.__vigiliaPuente = { version: BRIDGE_VERSION, crearMain: crearPuenteMain, instalarIsolated: instalarPuenteIsolated };
})();

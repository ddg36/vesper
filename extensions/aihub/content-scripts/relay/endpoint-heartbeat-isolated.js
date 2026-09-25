(() => {
  'use strict';

  const KEY = '__vesperEndpointHeartbeatV1';
  if (globalThis[KEY]) return;

  const IDENTITY_TIMEOUT_MS = 1500;
  let disposed = false;
  let seq = 0;
  let ultimoChannelId = null;

  // Heartbeat de identidad solamente. El bridge MAIN no lee composer, turnos
  // ni generación: esos datos pertenecen al supervisor CDP. En panes del
  // sidepanel el channelId sigue siendo necesario porque sender.tab no existe.
  function pedirIdentidadMain(timeoutMs = IDENTITY_TIMEOUT_MS) {
    return new Promise(resolve => {
      const requestId = `hb-${Date.now()}-${++seq}`;
      let hecho = false;
      const terminar = valor => {
        if (hecho) return;
        hecho = true;
        window.removeEventListener('message', onMsg);
        clearTimeout(reloj);
        resolve(valor);
      };
      const onMsg = event => {
        if (event.source !== window) return;
        const d = event.data;
        if (d?.type !== 'VESPER_ENDPOINT_HEARTBEAT_IDENTITY_RESPONSE' || d.requestId !== requestId) return;
        terminar(d);
      };
      const reloj = setTimeout(() => terminar(null), timeoutMs);
      window.addEventListener('message', onMsg);
      try {
        window.postMessage({ type: 'VESPER_ENDPOINT_HEARTBEAT_IDENTITY_REQUEST', requestId }, '*');
      } catch (_) { terminar(null); }
    });
  }

  function send(type, detail = {}) {
    if (disposed || !chrome?.runtime?.sendMessage) return;
    try {
      const pending = chrome.runtime.sendMessage({ type, ...detail });
      pending?.catch?.(() => {});
    } catch (_) {}
  }

  async function heartbeat(phase = 'heartbeat') {
    if (disposed) return null;
    const respuesta = await pedirIdentidadMain();
    if (disposed) return null;
    const snapshot = respuesta?.ok ? respuesta.snapshot : null;
    if (snapshot?.context?.channelId) ultimoChannelId = snapshot.context.channelId;
    send('VESPER_ENDPOINT_HEARTBEAT', { phase, snapshot });
    return snapshot;
  }

  // El bind del pane embebido (VESPER_RELAY_BIND -> relay-context) puede llegar
  // DESPUÉS del boot en SPAs pesadas (Gemini). Sin channelId el SW ignora el
  // heartbeat y no reintenta -> el endpoint nunca se registra y el RPC del
  // proveedor falla con "iframe no disponible". Reintentar hasta tener
  // channelId; una vez registrado, el modo event-driven toma la posta.
  async function bootHeartbeat(intento = 0) {
    if (disposed) return;
    const snapshot = await heartbeat(intento === 0 ? 'boot' : 'boot_retry');
    if (disposed) return;
    const embebido = snapshot?.context?.mode === 'embedded' || window.top !== window.self;
    if (embebido && !snapshot?.context?.channelId && intento < 10) {
      setTimeout(() => bootHeartbeat(intento + 1), 400 + intento * 350);
    }
  }


  function dispose(reason = 'pagehide') {
    if (disposed) return;
    disposed = true;
    try {
      const pending = chrome.runtime.sendMessage({ type: 'VESPER_ENDPOINT_RELEASE', reason, channelId: ultimoChannelId });
      pending?.catch?.(() => {});
    } catch (_) {}
    globalThis[KEY] = null;
  }

  globalThis[KEY] = Object.freeze({ heartbeat, dispose, mode: 'event-driven' });
  try {
    chrome.runtime.onMessage.addListener(message => {
      if (message?.type === 'VESPER_ENDPOINT_HEARTBEAT_REQUEST') heartbeat('background_request');
    });
  } catch (_) {}
  window.addEventListener('pagehide', () => dispose('pagehide'), { once: true });

  setTimeout(() => {
    if (!disposed) bootHeartbeat(0);
  }, 350);
})();

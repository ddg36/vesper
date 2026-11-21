(() => {
  'use strict';

  // Bridge MAIN mínimo para identidad/ruteo. No observa el DOM, no ejecuta
  // control de conversación y no mantiene timers. El supervisor CDP es quien
  // consulta el adapter cuando Aurora está realmente activa.
  const KEY = '__auroraRelayContextV1';
  if (globalThis[KEY]) return;

  const esTop = window.top === window;
  const adapter = globalThis.__auroraRelayV2?.findProvider?.(location) || null;
  if (!adapter) return;

  const clean = (value, max = 160) => value == null ? null : String(value).slice(0, max);
  let context = Object.freeze({
    surface: esTop ? 'tab' : 'embedded-unknown',
    surfaceInstanceId: null,
    paneId: null,
    channelId: null,
    role: null,
    runId: null,
    mode: esTop ? 'top-level' : 'embedded',
    providerId: adapter.id,
    boundAt: Date.now(),
  });

  const publish = () => {
    try { document.documentElement.dataset.auroraRelaySurfaceContext = JSON.stringify(context); } catch (_) {}
    return context;
  };

  const bind = input => {
    if (esTop || !input || typeof input !== 'object') return false;
    const surface = clean(input.surface || 'embedded-unknown', 64);
    const surfaceInstanceId = clean(input.surfaceInstanceId);
    const paneId = clean(input.paneId, 80);
    const channelId = clean(input.channelId || (surfaceInstanceId && paneId
      ? `${surfaceInstanceId}:${paneId}` : null), 240);
    context = Object.freeze({
      surface,
      surfaceInstanceId,
      paneId,
      channelId,
      role: clean(input.role, 80),
      runId: clean(input.runId, 160),
      mode: 'embedded',
      providerId: adapter.id,
      boundAt: Date.now(),
    });
    publish();
    return true;
  };

  const identity = () => {
    // Heartbeat de identidad estrictamente pasivo: location.href refleja SPA
    // navigation sin consultar turns/composer/generation del proveedor.
    const conversation = location.href;
    return {
      adapter: adapter.id,
      version: adapter.version,
      provider: location.hostname,
      conversation,
      capabilities: adapter.capabilities || {},
      context: { ...context },
      composerReady: null,
      generating: null,
      state: 'registered',
      passive: true,
    };
  };

  const onMessage = event => {
    const data = event.data;
    if (data?.type === 'AURORA_RELAY_REFLOW') {
      // El pane volvió a estar visible tras un park/occlusión. Chromium throttlea
      // la capa GPU del OOPIF mientras estuvo recortado y una transición CSS del
      // proveedor (p. ej. el sidebar de ChatGPT) puede quedar pintada a medias
      // aunque su DOM ya esté correcto. Un resize fuerza recompositar la capa.
      if (esTop || event.source !== window.parent) return;
      const kick = () => { try { window.dispatchEvent(new Event('resize')); } catch (_) {} };
      kick();
      requestAnimationFrame(() => requestAnimationFrame(kick));
      return;
    }
    if (data?.type === 'AURORA_RELAY_BIND') {
      if (esTop || event.source !== window.parent) return;
      if (!bind(data.context)) return;
      try { window.parent.postMessage({ type: 'AURORA_RELAY_BOUND', context: { ...context } }, '*'); } catch (_) {}
      return;
    }
    if (data?.type !== 'AURORA_ENDPOINT_HEARTBEAT_IDENTITY_REQUEST' || event.source !== window) return;
    try {
      window.postMessage({
        type: 'AURORA_ENDPOINT_HEARTBEAT_IDENTITY_RESPONSE',
        requestId: data.requestId,
        ok: true,
        snapshot: identity(),
      }, '*');
    } catch (_) {}
  };

  publish();
  globalThis.__auroraRelaySurfaceContext = () => ({ ...context });
  globalThis.__auroraEndpointIdentity = identity;
  globalThis[KEY] = Object.freeze({ identity, bind, passive: true });
  window.addEventListener('message', onMessage);
})();

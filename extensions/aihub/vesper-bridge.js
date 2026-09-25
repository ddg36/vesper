
function initVesperBridge(frame, opts) {
  const { serverUrl = 'http://localhost:7780', surface = 'sidepanel' } = opts || {};
  let VESPER_URL = normalizeVesperServerUrl(serverUrl);
  const ACTIVE_EXTENSIONS = ['aihub'];

  function normalizeVesperServerUrl(value) {
    try {
      const parsed = new URL(String(value || 'http://localhost:7780'));
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('unsupported_protocol');
      return parsed.origin;
    } catch (_) {
      return 'http://localhost:7780';
    }
  }

  function safeFramePostMessage(message, targetOrigin = VESPER_URL) {
    const target = frame?.contentWindow;
    if (!target) return false;
    try {
      target.postMessage(message, targetOrigin);
      return true;
    } catch (error) {
      try { console.warn('[BRIDGE] frame_post_failed', message?.type || 'unknown', targetOrigin, error?.message || error); } catch (_) {}
      return false;
    }
  }
  let _vesperToken = null;
  // El proveedor embebido puede recargar o montarse después del cambio de
  // tema. Mantener el último token permite reaplicarlo sin esperar otro click
  // en Settings.
  let _vesperThemeTokens = null;

  let _vesperThemeTrigger = null;

  function replayVesperThemeTokens(iframe) {
    if (!iframe?.contentWindow) return false;
    try {
      if (_vesperThemeTokens) {
        iframe.contentWindow.postMessage({
          type: 'VESPER_THEME_TOKENS', tokens: _vesperThemeTokens,
        }, '*');
      }
      if (_vesperThemeTrigger) {
        iframe.contentWindow.postMessage({ ..._vesperThemeTrigger }, '*');
      }
      return Boolean(_vesperThemeTokens || _vesperThemeTrigger);
    } catch (_) { return false; }
  }

  const _surfaceInstanceId = (() => {
    const key = 'vesper_surface_instance_id_v1';
    try {
      let id = sessionStorage.getItem(key);
      if (!id) {
        id = globalThis.crypto?.randomUUID?.() || `surface-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        sessionStorage.setItem(key, id);
      }
      return id;
    } catch (_) {
      return globalThis.crypto?.randomUUID?.() || `surface-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
  })();
  let _ownerWindowId = null;
  let _browserInstanceId = null;
  let _resolvingOwnerWindow = false;

  async function surfaceRoutingContext() {
    try {
      const currentWindow = await chrome.windows.getCurrent({ populate: false });
      if (Number.isInteger(currentWindow?.id)) _ownerWindowId = currentWindow.id;
    } catch (_) {}
    try {
      const identity = await chrome.runtime.sendMessage({
        type: 'VESPER_GET_ROUTING_CONTEXT',
        windowId: _ownerWindowId,
      });
      if (identity?.browserInstanceId) _browserInstanceId = identity.browserInstanceId;
    } catch (_) {}
    return {
      surface,
      surfaceInstanceId: _surfaceInstanceId,
      windowId: _ownerWindowId,
      browserInstanceId: _browserInstanceId,
    };
  }

  const _esHelperInterno = new URLSearchParams(location.search).get('vesper_helper') === '1';

  async function reportarSuperficie(phase) {
    if (_esHelperInterno) return;
    const routing = await surfaceRoutingContext();
    const payload = {
      type: 'VESPER_SURFACE_STATE',
      surface,
      instanceId: _surfaceInstanceId,
      windowId: routing.windowId,
      phase: phase || 'state',
      visible: document.visibilityState !== 'hidden',
      focused: document.hasFocus(),
      ts: Date.now(),
    };
    try {
      const pending = chrome.runtime.sendMessage(payload);
      pending?.catch?.(() => {});
    } catch (_) {}
  }

  if (!_esHelperInterno) {
    try {
      const port = chrome.runtime.connect({ name: `vesper_surface:${surface}:${_surfaceInstanceId}` });
      port.onDisconnect.addListener(() => {});
    } catch (_) {}

    queueMicrotask(() => reportarSuperficie('init'));
    window.addEventListener('focus', () => reportarSuperficie('focus'), true);
    window.addEventListener('blur', () => reportarSuperficie('blur'), true);
    document.addEventListener('visibilitychange', () => reportarSuperficie('visibility'));
    window.addEventListener('pagehide', () => reportarSuperficie('pagehide'));
    setInterval(() => reportarSuperficie('heartbeat'), 60000);
  }

  window.__vesper_bridgeLog = window.__vesper_bridgeLog || [];
  const _log = (type, detail) => {
    const entry = { t: Date.now(), type, detail };
    window.__vesper_bridgeLog.push(entry);
    if (window.__vesper_bridgeLog.length > 200) window.__vesper_bridgeLog.shift();
    console.log('[BRIDGE]', type, JSON.stringify(detail).slice(0, 200));
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'VESPER_BROWSER_TABS_CHANGED') {
      safeFramePostMessage({ type: 'VESPER_BROWSER_TABS_CHANGED', data: msg.data || null });
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'VESPER_NAV_FRAME_URL') {
      // background/navigator.js resolvió la URL real de un panel vía
      // webNavigation (SOP impide leerla del iframe cross-origin).
      _nav?.frameUrl(msg.paneId, msg.url);
      return false;
    }
    if (msg.type === 'VESPER_TOKEN_UPDATE') {
      _log('token_update', { token: msg.token?.slice(0, 8) });
      _vesperToken = msg.token;
      safeFramePostMessage({
        type: 'VESPER_TOKEN',
        token: msg.token,
        usuario_id: msg.usuario_id,
        serverUrl: msg.serverUrl || VESPER_URL,
      });
    }
    if (msg.type === 'VESPER_CLIPBOARD_READ_SURFACE') {
      navigator.clipboard.readText()
        .then(text => sendResponse({ ok: true, text }))
        .catch(error => sendResponse({ ok: false, error: error?.message || String(error), text: '' }));
      return true;
    }
    if (msg.type === 'VESPER_CLOUD_STALE_RECOVERY') {
      const paneId = String(msg.paneId || '');
      const target = paneId ? _llmFrames.get(paneId) : null;
      const expectedSurface = String(msg.surfaceInstanceId || '');
      const url = String(msg.url || target?.dataset.url || target?.src || '').trim();
      if (expectedSurface && expectedSurface !== _surfaceInstanceId) {
        sendResponse({ ok: false, error: 'surface_instance_mismatch' });
        return false;
      }
      if (!target || !url || !/^https?:\/\/chatgpt\.com\//i.test(url)) {
        sendResponse({ ok: false, error: 'stale_recovery_target_missing' });
        return false;
      }
      const ok = recoverStaleLlmFrame(target, { url, reason: msg.reason || 'provider_stale' });
      sendResponse({ ok, paneId, url, reset: ok });
      return false;
    }
    if (msg.type === 'VESPER_CLOUD_CDP_PROGRESS' && frame.contentWindow) {
      safeFramePostMessage(msg);
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'VESPER_AGENTIC_PROGRESS' && frame.contentWindow) {
      // windowId ausente (null/undefined) = progreso sin ventana atribuida (p. ej.
      // el ejecutor agéntico de un pane cloud): NO filtrar. Number(null) daba 0,
      // Number.isInteger(0) true, y el gate lo descartaba como ventana ajena.
      const rawWindowId = msg.origin?.windowId;
      const targetWindowId = rawWindowId == null ? null : Number(rawWindowId);
      if (Number.isInteger(targetWindowId) && Number.isInteger(_ownerWindowId)
          && targetWindowId !== _ownerWindowId) {
        return false;
      }
      safeFramePostMessage(msg);
      sendResponse({ ok: true });
      return false;
    }
  });

  let _helloTimer = null;
  let _helloAttempt = 0;
  const HELLO_RETRY_MS = 800;
  const HELLO_MAX_ATTEMPTS = 16;

  function sendHello() {
    // HELLO contains routing metadata only. The auth token is delivered through
    // VESPER_TOKEN once the Vesper frame is on the expected server origin.
    const sent = safeFramePostMessage({
      type:        'VESPER_EXT_HELLO',
      extensionId: chrome.runtime.id,
      extensions:  ACTIVE_EXTENSIONS,
      caps:        ['llmPanes', 'navPanes', 'labPreviewHost'],
      surface,
      surfaceInstanceId: _surfaceInstanceId,
      windowId: _ownerWindowId,
      browserInstanceId: _browserInstanceId,
    });
    if (_ownerWindowId == null && !_resolvingOwnerWindow) {
      _resolvingOwnerWindow = true;
      surfaceRoutingContext()
        .then(() => { if (_ownerWindowId != null) sendHello(); })
        .catch(() => {})
        .finally(() => { _resolvingOwnerWindow = false; });
    }
    return sent;
  }

  function startHelloLoop() {
    stopHelloLoop();
    _helloAttempt = 0;
    const tick = () => {
      _helloTimer = null;
      _helloAttempt += 1;
      sendHello();
      if (_helloAttempt >= HELLO_MAX_ATTEMPTS) return;
      _helloTimer = setTimeout(tick, HELLO_RETRY_MS);
    };
    tick();
  }

  function stopHelloLoop() {
    if (_helloTimer) { clearTimeout(_helloTimer); _helloTimer = null; }
    _helloAttempt = 0;
  }

  function setServerUrl(nextUrl) {
    const next = normalizeVesperServerUrl(nextUrl);
    if (next === VESPER_URL) return false;
    VESPER_URL = next;
    startHelloLoop();
    return true;
  }

  function replyToFrame(id, result) {
    safeFramePostMessage({ type: 'VESPER_BG_RESPONSE', id, result });
  }

  frame.addEventListener('load', () => {
    // The provider iframes live outside Vesper's UI iframe. A UI reload must
    // not destroy them: doing so loses their relay bindings and can route a
    // still-running multi-tool result into a different pane after remount.
    closeLlmMenu();
    setTimeout(startHelloLoop, 300);
    setTimeout(() => reenviarCloudOutbox('vesper_frame_load'), 700);
    setTimeout(() => reenviarCloudOutbox('vesper_frame_load_retry'), 2200);
  });

  const _llmLayer = document.createElement('div');
  _llmLayer.id = 'llm-layer';
  _llmLayer.style.cssText = 'position:fixed;inset:0;pointer-events:none;';
  document.body.appendChild(_llmLayer);
  const _llmFrames = new Map();

  // NAVIGATOR-VESPER — los <iframe> del navegador multi-panel los monta
  // nav-panes-host.js (compartido con lab-preview-host.js). Acá van al
  // #nav-layer del shell, fuera del iframe de Vesper UI; mapRect traduce las
  // coords locales del iframe de Vesper a coords del shell.
  const _nav = globalThis.__vesperNavPanesHost
    ? globalThis.__vesperNavPanesHost({ send: safeFramePostMessage, mapRect: rectDesdeVesper })
    : null;

  const _labPreviewLayer = document.createElement('div');
  _labPreviewLayer.id = 'vesper-lab-preview-layer';
  _labPreviewLayer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:20;';
  document.body.appendChild(_labPreviewLayer);
  const _labPreviewFrames = new Map();
  const _labPreviewSources = new Map();

  function deliverLabPreviewSource(id) {
    const iframe = _labPreviewFrames.get(id);
    const source = _labPreviewSources.get(id);
    if (!iframe?.contentWindow || !source) return false;
    try {
      iframe.contentWindow.postMessage({ type: 'VESPER_COMPONENT_LAB_PREVIEW', source }, '*');
      return true;
    } catch (_) { return false; }
  }

  function syncLabPreviewFrame(data) {
    const id = String(data?.previewId || '');
    if (!id) return;
    let iframe = _labPreviewFrames.get(id);
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:absolute;border:0;display:block;background:#fff;pointer-events:auto;z-index:1;';
      iframe.dataset.previewId = id;
      iframe.addEventListener('load', () => {
        deliverLabPreviewSource(id);
        setTimeout(() => deliverLabPreviewSource(id), 120);
      });
      _labPreviewLayer.appendChild(iframe);
      _labPreviewFrames.set(id, iframe);
    }
    iframe.__vesperLabId = String(data?.labId || iframe.__vesperLabId || '');
    iframe.dataset.vesperPreviewSlot = String(data?.slot || iframe.dataset.vesperPreviewSlot || 'primary');
    iframe.dataset.vesperViewport = String(data?.viewport || iframe.dataset.vesperViewport || '100%');
    const visible = data?.visible !== false;
    const r = rectDesdeVesper(data?.rect || {});
    const logicalWidth = Math.max(0, Number(data?.logicalWidth || 0));
    const scale = logicalWidth > 0 ? Math.min(1, r.width / logicalWidth) : 1;
    const renderedWidth = logicalWidth > 0 ? logicalWidth : Math.max(0, r.width);
    const renderedHeight = scale > 0 ? Math.max(0, r.height) / scale : Math.max(0, r.height);
    iframe.style.left = r.left + 'px';
    iframe.style.top = r.top + 'px';
    iframe.style.width = renderedWidth + 'px';
    iframe.style.height = renderedHeight + 'px';
    iframe.style.transformOrigin = 'top left';
    iframe.style.transform = scale < 1 ? `scale(${scale})` : 'none';
    iframe.style.display = visible && r.width > 1 && r.height > 1 ? 'block' : 'none';
    iframe.style.pointerEvents = visible ? 'auto' : 'none';
    iframe.dataset.vesperLogicalWidth = logicalWidth > 0 ? String(logicalWidth) : '';
    iframe.dataset.vesperScale = String(scale);
    const rawUrl = String(data?.url || '/ui/labs/apps/component-preview/index.html');
    const targetUrl = rawUrl.startsWith('http')
      ? rawUrl
      : `http://127.0.0.1:7780${rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`}`;
    if (iframe.dataset.url !== targetUrl) {
      iframe.dataset.url = targetUrl;
      iframe.src = targetUrl;
    }
  }

  function updateLabPreviewSource(data) {
    const id = String(data?.previewId || '');
    if (!id) return;
    _labPreviewSources.set(id, data?.source || {});
    deliverLabPreviewSource(id);
  }

  function redeliverReadyLabPreview(event) {
    if (event?.data?.type !== 'VESPER_COMPONENT_LAB_READY') return false;
    for (const [id, iframe] of _labPreviewFrames.entries()) {
      if (iframe?.contentWindow !== event.source) continue;
      deliverLabPreviewSource(id);
      return true;
    }
    return false;
  }

  function relayRenderedLabPreview(event) {
    if (event?.data?.type !== 'VESPER_COMPONENT_LAB_RENDERED') return false;
    for (const [id, iframe] of _labPreviewFrames.entries()) {
      if (iframe?.contentWindow !== event.source) continue;
      safeFramePostMessage({
        type: 'VESPER_LAB_PREVIEW_RENDERED',
        labId: iframe.__vesperLabId || 'style-builder',
        previewId: id,
        renderToken: event.data?.renderToken || null,
        ok: event.data?.ok !== false,
        error: event.data?.error || null,
      });
      return true;
    }
    return false;
  }

  function relayLabPreviewInspector(event) {
    if (event?.data?.type !== 'VESPER_COMPONENT_LAB_INSPECTOR') return false;
    for (const [id, iframe] of _labPreviewFrames.entries()) {
      if (iframe?.contentWindow !== event.source) continue;
      safeFramePostMessage({
        type: 'VESPER_LAB_PREVIEW_INSPECTOR',
        labId: iframe.__vesperLabId || 'style-builder',
        previewId: id,
        instances: Array.isArray(event.data?.instances) ? event.data.instances : [],
      });
      return true;
    }
    return false;
  }

  function relayLabPreviewLayout(event) {
    if (event?.data?.type !== 'VESPER_COMPONENT_LAB_LAYOUT_CHANGE') return false;
    for (const [id, iframe] of _labPreviewFrames.entries()) {
      if (iframe?.contentWindow !== event.source) continue;
      safeFramePostMessage({
        type: 'VESPER_LAB_PREVIEW_LAYOUT_CHANGE',
        labId: iframe.__vesperLabId || 'style-builder',
        previewId: id,
        instanceId: String(event.data?.instanceId || ''),
        offset: event.data?.offset || { x: 0, y: 0 },
        scope: event.data?.scope,
        css: typeof event.data?.css === 'string' ? event.data.css : undefined,
      });
      return true;
    }
    return false;
  }

  function parkLabPreviews(labId) {
    const wanted = String(labId || '');
    for (const iframe of _labPreviewFrames.values()) {
      if (wanted && iframe.__vesperLabId !== wanted) continue;
      iframe.style.display = 'none';
      iframe.style.pointerEvents = 'none';
    }
  }

  let _vesperInputFocusLease = null;

  function restoreVesperInputFocus(detail = {}) {
    const lease = _vesperInputFocusLease;
    if (!lease || (detail.leaseId && detail.leaseId !== lease.leaseId)) return false;
    if (detail.paneId && detail.paneId !== lease.paneId) return false;
    // No robar foco si hay un steering composer abierto: el usuario está
    // escribiendo en el panel de Vesper, no en el proveedor.
    if (typeof window !== 'undefined' && window.__vesperSteeringOpen) return false;
    try { frame.focus({ preventScroll: true }); } catch (_) { try { frame.focus(); } catch (_) {} }
    try {
      safeFramePostMessage({
        type: 'VESPER_INPUT_FOCUS_RESTORE', leaseId: lease.leaseId,
        paneId: lease.paneId, reason: detail.reason || 'provider-focus-transaction',
      });
    } catch (_) {}
    return true;
  }

  function reattachLlmFrameSurface(iframe, reason) {
    if (!iframe?.isConnected) return false;
    // Nunca desmontar ni pasar por display:none: varios proveedores pausan su
    // DOM/stream al perder la superficie. Un reflow basta para despertar la
    // capa sin matar el contexto del iframe.
    void iframe.offsetWidth;
    iframe.dataset.vesperSurfaceWakeCount = String(Number(iframe.dataset.vesperSurfaceWakeCount || 0) + 1);
    iframe.dataset.vesperSurfaceWakeReason = String(reason || 'wake');
    _log('llm_surface_reattach', {
      paneId: iframe.__vesperRelayContext?.paneId || null,
      reason: iframe.dataset.vesperSurfaceWakeReason,
    });
    return true;
  }

  function applyLlmFrameActivity(iframe) {
    if (!iframe) return;
    const parked = !!iframe.__vesperHiddenRequested;
    const coveredByVesper = iframe.__vesperPresentationRequested === 'vesper';
    const coveredByGridWindow = !!iframe.__vesperOccludedRequested;
    // Parking visual: conserva viewport, ejecución y relay, pero lo saca por
    // completo de Settings/otras vistas. visibility:hidden sí congela algunos
    // sitios, así que no se usa. Antes se trasladaba el iframe bien afuera
    // del viewport con un transform — se sacó: Chromium throttlea por su
    // cuenta los iframes cross-origin que no intersectan el viewport (un
    // chequeo geométrico de posición). Después se probó opacity:0 — evita
    // eso, pero no hay garantía de que ALGÚN heurístico de throttling mire
    // también opacity/visibility computada, no sólo intersección.
    // Antes: z-index negativo. NO funciona con iframes cross-origin (Gemini,
    // ChatGPT...): cada uno se compone en su propio proceso como una capa GPU
    // independiente que NO respeta el orden de pintado del documento padre
    // cuando lo que deberia taparla (el frame de Vesper) esta en otra capa y
    // sin fondo opaco que la ocluya. Resultado: el DOM decia z=-1/parked pero
    // el compositor seguia pintando el pane sobre la vista Home. Confirmado en
    // vivo por CDP: DOM 'oculto' vs screenshot 'visible'.
    // Ahora: clip-path inset(100%). Recorta a nivel de compositor, la unica
    // familia que la capa cross-origin SI respeta. Y no cuenta como cambio de
    // interseccion: el iframe conserva opacity:1, tamano, posicion y viewport
    // reales, asi que ningun heuristico de throttling lo delata como oculto.
    // El relay y la ejecucion siguen vivos; solo desaparece de la vista.
    iframe.style.display = 'block';
    iframe.style.visibility = 'visible';
    const requestedZoom = Math.max(0.1, Math.min(1, Number(iframe.__vesperZoomRequested) || 1));
    iframe.style.transformOrigin = 'top left';
    iframe.style.transform = requestedZoom < 0.999 ? `scale(${requestedZoom})` : 'none';
    // Turno en curso mientras el pane está parked: Vesper está escribiendo/
    // leyendo por CDP. El clip a 1px lo throttlea (Chromium mira intersección
    // geométrica) y las lecturas del DOM llegan vacías -> "no emitió respuesta".
    // Durante el turno lo dejamos con intersección REAL (sin clip) pero casi
    // invisible (opacity 0.02, detrás de la UI, sin eventos): no lo throttlea
    // y no molesta. Se restaura al terminar (VESPER_LLM_SLEEP).
    if ((parked || coveredByVesper || coveredByGridWindow) && iframe.__vesperForceAwake) {
      iframe.style.zIndex = '-1';
      iframe.style.clipPath = 'none';
      iframe.style.opacity = '0.02';
      iframe.style.pointerEvents = 'none';
      iframe.setAttribute('aria-hidden', 'true');
      iframe.dataset.vesperActivity = 'awake-hidden';
      iframe.__vesperActivityHidden = true;
      return;
    }
    iframe.style.opacity = '1';
    // No tocar z-index/clip acá cuando no está parked: syncLlmPanes ya dejó el
    // z-index en 1/2 según pane.active justo antes de llamar a esta función.
    if (parked) {
      iframe.style.zIndex = '-1';
      // No recortar el 100%: Chromium deja de materializar el árbol de texto
      // de algunos proveedores (ChatGPT crea el turno, pero el markdown queda
      // vacío). Conservamos un píxel compuesto detrás de Vesper: es
      // imperceptible, mantiene el viewport completo y fuerza el pintado del
      // iframe sin traerlo al frente ni robar foco.
      iframe.style.clipPath = 'inset(0 calc(100% - 1px) calc(100% - 1px) 0)';
    } else if (coveredByVesper || coveredByGridWindow) {
      // Vesper Chat ocupa visualmente este mismo pane, pero el proveedor
      // conserva tamaño, intersección y su píxel compuesto para no pausar.
      // GridSessions usa el mismo recorte para las ventanas que permanecen
      // detrás de un pane flotante y lo revierte al minimizar.
      iframe.style.zIndex = '-1';
      iframe.style.clipPath = 'inset(0 calc(100% - 1px) calc(100% - 1px) 0)';
    } else {
      iframe.style.clipPath = 'none';
    }
    iframe.style.pointerEvents = parked || coveredByVesper || coveredByGridWindow || iframe.__vesperInteractiveRequested === false
      ? 'none' : 'auto';
    iframe.setAttribute('aria-hidden', parked || coveredByVesper || coveredByGridWindow ? 'true' : 'false');
    const shown = !parked && !coveredByVesper && !coveredByGridWindow;
    iframe.dataset.vesperActivity = parked ? (iframe.__vesperBusy ? 'parked-busy' : 'parked')
      : coveredByVesper ? (iframe.__vesperBusy ? 'vesper-chat-busy' : 'vesper-chat')
      : coveredByGridWindow ? (iframe.__vesperBusy ? 'grid-occluded-busy' : 'grid-occluded')
      : (iframe.__vesperBusy ? 'busy' : 'visible');
    // Al volver de un park/occlusión, el OOPIF pudo quedar con una transición CSS
    // pintada a medias (sidebar de ChatGPT en 52px con DOM ya en 260). Un resize
    // adentro recompone la capa. Sólo en el flanco oculto -> visible.
    if (shown && iframe.__vesperActivityHidden) {
      iframe.__vesperActivityHidden = false;
      const kick = () => { try { iframe.contentWindow?.postMessage({ type: 'VESPER_RELAY_REFLOW' }, '*'); } catch (_) {} };
      kick();
      setTimeout(kick, 260);
    } else if (!shown) {
      iframe.__vesperActivityHidden = true;
    }
  }

  function setLlmFrameBusy(iframe, busy) {
    if (!iframe) return;
    clearTimeout(iframe.__vesperBusySurfaceTimer);
    iframe.__vesperBusy = !!busy;
    applyLlmFrameActivity(iframe);
    if (iframe.__vesperBusy) {
      iframe.__vesperBusySurfaceTimer = setTimeout(() => {
        iframe.__vesperBusySurfaceTimer = null;
        if (iframe.isConnected && iframe.__vesperBusy) reattachLlmFrameSurface(iframe, 'busy_watchdog');
      }, 15000);
    } else {
      iframe.__vesperBusySurfaceTimer = null;
    }
  }

  const CLOUD_OUTBOX_CLAVE = 'cloud_answer_outbox_v1';
  let _cloudOutboxQueue = Promise.resolve();

  const cloudOutboxId = (requestId, paneId = 'cloud') => `${paneId}:${requestId}`;

  function conCloudOutbox(task) {
    const run = () => Promise.resolve().then(task);
    _cloudOutboxQueue = _cloudOutboxQueue.then(run, run);
    return _cloudOutboxQueue;
  }

  async function leerCloudOutbox() {
    if (!_vesperToken) return {};
    const res = await fetch(`${VESPER_URL}/api/extensions/relay/settings/${CLOUD_OUTBOX_CLAVE}`, {
      headers: { Authorization: `Bearer ${_vesperToken}` },
    });
    if (!res.ok) return {};
    const body = await res.json().catch(() => null);
    if (!body?.value) return {};
    try {
      const value = JSON.parse(body.value);
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch (_) {
      return {};
    }
  }

  async function escribirCloudOutbox(outbox) {
    if (!_vesperToken) return;
    await fetch(`${VESPER_URL}/api/extensions/relay/settings/${CLOUD_OUTBOX_CLAVE}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${_vesperToken}` },
      body: JSON.stringify({ value: JSON.stringify(outbox) }),
    });
  }

  function guardarCloudAnswer(message) {
    return conCloudOutbox(async () => {
      const outbox = await leerCloudOutbox();
      const paneId = message.__llmPane || 'cloud';
      const id = cloudOutboxId(message.requestId, paneId);
      const liviano = { ...message, __llmPane: paneId };
      if (liviano.images) delete liviano.images;
      outbox[id] = {
        message: liviano,
        savedAt: outbox[id]?.savedAt || Date.now(),
        updatedAt: Date.now(),
      };
      await escribirCloudOutbox(outbox);
      _log('cloud_answer_stored', { requestId: message.requestId, paneId, imgs: message.images?.length || 0 });
      return liviano;
    });
  }

  function confirmarCloudAnswer(requestId, paneId = 'cloud') {
    if (!requestId) return Promise.resolve(false);
    return conCloudOutbox(async () => {
      const outbox = await leerCloudOutbox();
      const id = cloudOutboxId(requestId, paneId);
      if (!outbox[id]) return false;
      delete outbox[id];
      await escribirCloudOutbox(outbox);
      _log('cloud_answer_acked', { requestId, paneId });
      return true;
    });
  }

  async function reenviarCloudOutbox(reason = 'sync') {
    try {
      const outbox = await leerCloudOutbox();
      const entries = Object.values(outbox).sort((a, b) => Number(a.savedAt || 0) - Number(b.savedAt || 0));
      for (const entry of entries) {
        if (!entry?.message?.requestId) continue;
        safeFramePostMessage({
          ...entry.message,
          __vesperOutboxReplay: true,
        });
      }
      if (entries.length) _log('cloud_outbox_replay', { reason, count: entries.length });
      return entries.length;
    } catch (error) {
      _log('cloud_outbox_error', { reason, error: error?.message || String(error) });
      return 0;
    }
  }

  function rectDesdeVesper(r) {
    const host = frame.getBoundingClientRect();
    const sx = host.width / (frame.clientWidth || host.width || 1);
    const sy = host.height / (frame.clientHeight || host.height || 1);
    return {
      left: host.left + r.left * sx,
      top: host.top + r.top * sy,
      width: r.width * sx,
      height: r.height * sy,
      bottom: host.top + (r.top + r.height) * sy,
    };
  }

  function recoverStaleLlmFrame(iframe, { url = '', reason = 'provider_stale' } = {}) {
    if (!iframe?.isConnected) return false;
    const targetUrl = String(url || iframe.dataset.url || iframe.src || '').trim();
    if (!/^https?:\/\/chatgpt\.com\//i.test(targetUrl)) return false;
    const count = Number(iframe.dataset.vesperStaleRecoveryCount || 0);
    if (count >= 2 && Date.now() - Number(iframe.dataset.vesperStaleRecoveryAt || 0) < 120000) {
      _log('llm_stale_recovery_suppressed', { paneId: iframe.__vesperRelayContext?.paneId || null, reason, count });
      return false;
    }
    clearTimeout(iframe.__vesperStaleRecoveryTimer);
    iframe.dataset.vesperStaleRecoveryCount = String(count + 1);
    iframe.dataset.vesperStaleRecoveryAt = String(Date.now());
    iframe.dataset.vesperStaleRecoveryReason = String(reason);
    iframe.__vesperRelayBindSignatures = Object.create(null);
    iframe.dataset.url = '';
    iframe.src = 'about:blank';
    iframe.__vesperStaleRecoveryTimer = setTimeout(() => {
      if (!iframe.isConnected) return;
      iframe.dataset.url = targetUrl;
      iframe.src = targetUrl;
      _log('llm_stale_recovery_reload', {
        paneId: iframe.__vesperRelayContext?.paneId || null, url: targetUrl, reason,
      });
    }, 180);
    _log('llm_stale_recovery_start', {
      paneId: iframe.__vesperRelayContext?.paneId || null, url: targetUrl, reason,
    });
    return true;
  }

  function relayContextForPane(pane) {
    const paneId = String(pane?.id || 'cloud');
    return {
      surface: String(pane?.surface || 'llmcloud'),
      surfaceInstanceId: _surfaceInstanceId,
      paneId,
      channelId: `${_surfaceInstanceId}:${paneId}`,
      role: pane?.role == null ? null : String(pane.role),
      runId: pane?.runId == null ? null : String(pane.runId),
      mode: 'embedded',
    };
  }

  function bindRelayFrame(iframe, { reason = 'sync', force = false } = {}) {
    const context = iframe?.__vesperRelayContext;
    if (!context || !iframe.contentWindow) return false;
    const signature = JSON.stringify(context);
    const signatures = iframe.__vesperRelayBindSignatures ||= Object.create(null);
    if (!force && signatures[reason] === signature) return false;
    try {
      iframe.contentWindow.postMessage({ type: 'VESPER_RELAY_BIND', context }, '*');
      signatures[reason] = signature;
      _log('relay_bind', { surface: context.surface, paneId: context.paneId, channelId: context.channelId, reason });
      return true;
    } catch (_) { return false; }
  }

  function syncLlmPanes(panes, hidden, surface) {
    const vistos = new Set();
    for (const pane of (panes || [])) {
      vistos.add(pane.id);
      let f = _llmFrames.get(pane.id);
      if (!f) {
        f = document.createElement('iframe');
        f.allow = 'clipboard-read; clipboard-write; microphone; camera; identity-credentials-get; publickey-credentials-get; storage-access';
        f.style.cssText = 'position:absolute;border:none;display:block;background:#fff;pointer-events:auto;';
        _llmLayer.appendChild(f);
        _llmFrames.set(pane.id, f);
        f.addEventListener('load', () => {
          bindRelayFrame(f, { reason: 'load', force: true });
          replayVesperThemeTokens(f);
          setTimeout(() => { bindRelayFrame(f, { reason: 'load_retry_350', force: true }); replayVesperThemeTokens(f); }, 350);
          setTimeout(() => { bindRelayFrame(f, { reason: 'load_retry_1200', force: true }); replayVesperThemeTokens(f); }, 1200);
        });
      }
      f.__vesperSurface = surface || pane.surface || f.__vesperSurface || null;
      f.__vesperRelayContext = relayContextForPane(pane);
      if (f.dataset.url !== pane.url) {
        f.__vesperRelayBindSignatures = Object.create(null);
        f.dataset.url = pane.url;
        f.src = pane.url;
      } else bindRelayFrame(f, { reason: 'sync' });
      replayVesperThemeTokens(f);
      const r = rectDesdeVesper(pane.rect);
      const hasUsefulRect = r.width >= 2 && r.height >= 2;
      const requestedZoom = Math.max(0.1, Math.min(1, Number(pane.zoom) || 1));
      f.__vesperZoomRequested = requestedZoom;
      if (hidden) {
        // Un reporte estacionado puede llegar con placeholder 1×1 porque la
        // vista ya fue colapsada. No reducimos el viewport real: conservar sus
        // dimensiones es lo que permite al proveedor seguir trabajando en
        // segundo plano. Solo aplica mientras esta pane sigue sin medir.
        if (!f.__vesperHasUsefulRect) {
          f.style.left = r.left + 'px';
          f.style.top = r.top + 'px';
        }
      } else {
        // Visible: aplicar siempre el rect fresco, aunque sea degenerado en
        // este tick. Conservar un tamaño viejo acá es lo que hacía que, al
        // volver a mostrar una pane que alguna vez estuvo expandida, se viera
        // pegada a ese tamaño anterior en vez de encoger a mini/foco actual.
        f.style.left = r.left + 'px';
        f.style.top = r.top + 'px';
        // En preview el viewport interno sigue siendo grande y se reduce por
        // transform. En uso normal requestedZoom=1 y queda exactamente 1:1.
        f.style.width = (r.width / requestedZoom) + 'px';
        f.style.height = (r.height / requestedZoom) + 'px';
        f.__vesperHasUsefulRect = hasUsefulRect;
      }
      f.style.zIndex = pane.active ? '2' : '1';
      f.__vesperInteractiveRequested = pane.interactive !== false;
      f.__vesperPresentationRequested = pane.presentation === 'vesper' ? 'vesper' : 'provider';
      // En foco todos los panes se apilan en el MISMO rect. Los iframes
      // cross-origin componen en su propia capa GPU y no respetan el z-index
      // del padre: el usuario ve uno pero el hit-test manda el click a otro ->
      // "los clics no hacen nada". Los que no son el activo se recortan a 1px
      // (siguen ejecutando, no tapan al activo ni le roban el puntero).
      const apiladoDetras = (panes || []).length > 1 && !pane.active
        && (panes || []).some(p => p.active);
      f.__vesperOccludedRequested = !!pane.occluded || apiladoDetras;
      f.__vesperHiddenRequested = !!hidden;
      applyLlmFrameActivity(f);
    }
    for (const [id, f] of _llmFrames) {
      if (vistos.has(id)) continue;
      if (surface && f.__vesperSurface && f.__vesperSurface !== surface) continue;
      clearTimeout(f.__vesperBusySurfaceTimer);
      f.remove();
      _llmFrames.delete(id);
    }
  }

  function parkLlmPanes() {
    for (const [, frame] of _llmFrames) {
      frame.__vesperHiddenRequested = true;
      frame.__vesperInteractiveRequested = false;
      applyLlmFrameActivity(frame);
    }
  }

  let _llmMenuEl = null;
  let _llmMenuOutsideHandler = null;
  let _llmMenuOutsideTimer = null;

  function closeLlmMenu() {
    if (_llmMenuEl) { _llmMenuEl.remove(); _llmMenuEl = null; }
    if (_llmMenuOutsideTimer) {
      clearTimeout(_llmMenuOutsideTimer);
      _llmMenuOutsideTimer = null;
    }
    if (_llmMenuOutsideHandler) {
      document.removeEventListener('mousedown', _llmMenuOutsideHandler, true);
      _llmMenuOutsideHandler = null;
    }
  }

  const VESPER_TOKENS_BY_MODE = Object.freeze({
    dark: {
      surface: '#0d0f12',
      border: 'rgba(255,255,255,.085)',
      accent: '#a78bfa',
      accentGlow: 'color-mix(in srgb, #a78bfa 16%, transparent)',
      text: '#f2f4f7',
      textMuted: '#a1a8b3',
      hover: 'rgba(255,255,255,.055)',
      shadow: '0 12px 32px rgba(0,0,0,.5)',
    },
    light: {
      surface: '#ffffff',
      border: 'rgba(15,23,42,.12)',
      accent: '#a78bfa',
      accentGlow: 'color-mix(in srgb, #a78bfa 14%, transparent)',
      text: '#10131a',
      textMuted: '#4b5565',
      hover: 'rgba(15,23,42,.055)',
      shadow: '0 12px 32px rgba(15,23,42,.16)',
    },
  });

  function openLlmMenu(anchor, options, activeIds, themeMode, placement = 'below', channel = 'provider', title = '') {
    closeLlmMenu();
    const anchorTop = Number.isFinite(anchor.top) ? anchor.top : anchor.bottom;
    const anchorHeight = Number.isFinite(anchor.height) ? anchor.height : Math.max(0, anchor.bottom - anchorTop);
    anchor = rectDesdeVesper({ ...anchor, top: anchorTop, width: anchor.width || 0, height: anchorHeight });
    const t = VESPER_TOKENS_BY_MODE[themeMode] || VESPER_TOKENS_BY_MODE.dark;
    const m = document.createElement('div');
    m.style.cssText = `position:absolute;left:${anchor.left}px;top:${anchor.bottom + 4}px;width:220px;max-height:320px;overflow-y:auto;z-index:2147483647;background:${t.surface};border:1px solid ${t.border};border-radius:10px;box-shadow:${t.shadow};padding:4px;display:flex;flex-direction:column;gap:2px;pointer-events:auto;font:12px system-ui;`;
    m.dataset.channel = channel;
    if (title) {
      const heading = document.createElement('div');
      heading.textContent = title;
      heading.style.cssText = `padding:6px 8px 5px;color:${t.text};font:700 11px system-ui;border-bottom:1px solid ${t.border};margin-bottom:2px;`;
      m.appendChild(heading);
    }
    for (const u of options) {
      const b = document.createElement('button');
      const active = activeIds.includes(u.id);
      b.disabled = Boolean(u.disabled);
      b.style.cssText = `display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid ${active ? t.accent : 'transparent'};border-radius:6px;text-align:left;cursor:${u.disabled ? 'not-allowed' : 'pointer'};background:${active ? t.accentGlow : 'transparent'};color:${active ? t.text : t.textMuted};opacity:${u.disabled ? '.42' : '1'};font:12px system-ui;transition:background .12s,border-color .12s;`;
      b.onmouseenter = () => { if (!active) b.style.background = t.hover; };
      b.onmouseleave = () => { if (!active) b.style.background = 'transparent'; };
      if (u.icono) {
        const img = document.createElement('img');
        img.src = u.icono; img.style.cssText = 'width:16px;height:16px;border-radius:3px;flex-shrink:0;';
        img.onerror = () => { img.style.display = 'none'; };
        b.appendChild(img);
      }
      const textWrap = document.createElement('span');
      textWrap.style.cssText = 'display:flex;flex:1;min-width:0;flex-direction:column;gap:2px;';
      const sp = document.createElement('span');
      sp.textContent = u.nombre; sp.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      textWrap.appendChild(sp);
      if (u.descripcion) {
        const small = document.createElement('small');
        small.textContent = u.descripcion;
        small.style.cssText = `overflow:hidden;color:${t.textMuted};font:9px/1.25 system-ui;text-overflow:ellipsis;white-space:nowrap;`;
        textWrap.appendChild(small);
      }
      b.appendChild(textWrap);
      if (u.soloTab) {
        const tag = document.createElement('span');
        tag.textContent = '↗'; tag.title = 'Se abre en pestaña (bloqueado en panel)';
        tag.style.cssText = 'opacity:.5;flex-shrink:0;';
        b.appendChild(tag);
      }
      b.onclick = () => {
        safeFramePostMessage({ type: 'VESPER_LLM_MENU_PICK', id: u.id, channel });
        closeLlmMenu();
      };
      m.appendChild(b);
    }
    _llmLayer.appendChild(m);
    if (placement === 'above') {
      const gap = 6;
      const viewportBottom = window.innerHeight - anchor.top + gap;
      m.dataset.placement = 'above';
      m.style.top = 'auto';
      m.style.bottom = `${Math.max(8, viewportBottom)}px`;
      m.style.maxHeight = `${Math.max(48, anchor.top - gap - 8)}px`;
      m.style.transformOrigin = 'bottom left';
      m.style.boxShadow = themeMode === 'light'
        ? '0 -12px 32px rgba(15,23,42,.16)'
        : '0 -12px 32px rgba(0,0,0,.5)';
    }
    _llmMenuEl = m;
    _llmMenuOutsideTimer = setTimeout(() => {
      _llmMenuOutsideTimer = null;
      const onDown = (ev) => {
        if (_llmMenuEl && !_llmMenuEl.contains(ev.target)) {
          closeLlmMenu();
          safeFramePostMessage({ type: 'VESPER_LLM_MENU_CLOSED', channel });
        }
      };
      _llmMenuOutsideHandler = onDown;
      document.addEventListener('mousedown', onDown, true);
    }, 0);
  }

  window.addEventListener('message', (e) => {
    const t = e.data?.type;
    if (t === 'VESPER_PROVIDER_ACTIVITY') {
      const matchedFrame = [..._llmFrames].find(([, iframe]) => iframe.contentWindow === e.source);
      if (!matchedFrame?.[1]) return;
      const iframe = matchedFrame[1];
      setLlmFrameBusy(iframe, Boolean(e.data.active));
      iframe.dataset.vesperProviderActivity = e.data.active ? 'active' : 'idle';
      _log('provider_activity', {
        paneId: matchedFrame[0], active: Boolean(e.data.active),
        requestId: e.data.requestId || null, reason: e.data.reason || null,
      });
      try {
        e.source.postMessage({ type: 'VESPER_PROVIDER_ACTIVITY_ACK', activityId: e.data.activityId || null }, '*');
      } catch (_) {}
      return;
    }
    if (t === 'VESPER_CLOUD_FOCUS_RESTORE') {
      const matchedFrame = [..._llmFrames].find(([, iframe]) => iframe.contentWindow === e.source);
      if (!matchedFrame?.[1]) return;
      const paneId = matchedFrame[0];
      restoreVesperInputFocus({ ...e.data, paneId });
      return;
    }
    if (t === 'VESPER_CLOUD_FOCUS_INPUT' || t === 'VESPER_CLOUD_FOCUS_RELEASE') {
      const matchedFrame = [..._llmFrames].find(([, iframe]) => iframe.contentWindow === e.source);
      if (!matchedFrame?.[1]) return;
      const paneId = matchedFrame[0];
      const lease = _vesperInputFocusLease;
      if (!lease || lease.paneId !== paneId || e.data.leaseId !== lease.leaseId) return;
      if (typeof window !== 'undefined' && window.__vesperSteeringOpen) {
        return;
      }
      try { frame.focus({ preventScroll: true }); } catch (_) { try { frame.focus(); } catch (_) {} }
      safeFramePostMessage({
        ...e.data,
        type: t === 'VESPER_CLOUD_FOCUS_INPUT'
          ? 'VESPER_INPUT_FOCUS_RESCUE' : 'VESPER_INPUT_FOCUS_RELEASE',
        paneId,
      });
      if (t === 'VESPER_CLOUD_FOCUS_RELEASE') _vesperInputFocusLease = null;
      return;
    }
    if (t === 'VESPER_CLOUD_CHUNK' || t === 'VESPER_CLOUD_ANSWER' || t === 'VESPER_CLOUD_NEW_CHAT_ANSWER' || t === 'VESPER_CLOUD_READY' || t === 'VESPER_CLOUD_STATUS' || t === 'VESPER_CLOUD_RESETTING' || t === 'VESPER_RELAY_BOUND' || t === 'VESPER_CLOUD_NAV_CHANGED' || t === 'VESPER_CLOUD_SYNC_HILO' || t === 'VESPER_CLOUD_WHERE_AM_I_ANSWER' || t === 'VESPER_CLOUD_TOOL_STALLED' || t === 'VESPER_CLOUD_ANSWER_NOW_ANSWER' || t === 'VESPER_CLOUD_STEER_ANSWER' || t === 'VESPER_AGENTIC_PROGRESS') {
      const matchedFrame = [..._llmFrames].find(([, iframe]) => iframe.contentWindow === e.source);
      // Las respuestas de un proveedor sólo son válidas si vienen de uno de
      // nuestros iframes registrados. Nunca uses el pane enviado por el
      // mensaje como fallback: una tab de ChatGPT abierta aparte también
      // puede emitir eventos con ese mismo nombre y contaminar la sesión.
      if (!matchedFrame?.[1]) return;
      const paneId = matchedFrame[0];
      if (t === 'VESPER_CLOUD_READY' && matchedFrame?.[1]) bindRelayFrame(matchedFrame[1], { reason: 'ready' });
      if (matchedFrame?.[1] && (t === 'VESPER_CLOUD_ANSWER' || t === 'VESPER_CLOUD_NEW_CHAT_ANSWER' || t === 'VESPER_CLOUD_RESETTING')) {
        setLlmFrameBusy(matchedFrame[1], false);
      }
      if (matchedFrame?.[1] && e.data.url && (t === 'VESPER_CLOUD_NAV_CHANGED' || t === 'VESPER_CLOUD_NEW_CHAT_ANSWER')) {
        matchedFrame[1].dataset.url = e.data.url;
      }
      const forwarded = { ...e.data, __llmPane: paneId };
      if (t === 'VESPER_CLOUD_ANSWER' && e.data.requestId) {
        guardarCloudAnswer(forwarded)
          .catch(error => _log('cloud_answer_store_failed', { requestId: e.data.requestId, error: error?.message || String(error) }))
          .finally(() => safeFramePostMessage(forwarded));
      } else {
        safeFramePostMessage(forwarded);
      }
      return;
    }
    if (e.origin === VESPER_URL && (t === 'VESPER_CLOUD_ASK' || t === 'VESPER_CLOUD_STOP' || t === 'VESPER_CLOUD_PING' || t === 'VESPER_CLOUD_NEW_CHAT' || t === 'VESPER_CLOUD_WHERE_AM_I' || t === 'VESPER_CLOUD_ANSWER_NOW' || t === 'VESPER_CLOUD_STEER' || t === 'VESPER_CLOUD_RUN_ACTIVE')) {
      const paneId = e.data.__llmPane || 'cloud';
      const targetFrame = _llmFrames.get(paneId);
      if (t === 'VESPER_CLOUD_ASK' || t === 'VESPER_CLOUD_NEW_CHAT' || t === 'VESPER_CLOUD_ANSWER_NOW') {
        setLlmFrameBusy(targetFrame, true);
      }
      const preserveVesperFocus = t === 'VESPER_CLOUD_ASK'
        && _vesperInputFocusLease?.paneId === paneId;
      targetFrame?.contentWindow?.postMessage({
        ...e.data,
        preserveVesperFocus,
        focusLeaseId: preserveVesperFocus ? _vesperInputFocusLease.leaseId : undefined,
      }, '*');
      return;
    }

    if (redeliverReadyLabPreview(e)) return;
    if (relayRenderedLabPreview(e)) return;
    if (relayLabPreviewInspector(e)) return;
    if (relayLabPreviewLayout(e)) return;

    if (e.origin !== VESPER_URL) return;

    if (e.data?.type === 'VESPER_INPUT_FOCUS_LEASE') {
      if (e.data.active) {
        _vesperInputFocusLease = {
          leaseId: String(e.data.leaseId || ''),
          paneId: String(e.data.paneId || 'cloud'),
          kind: String(e.data.kind || 'input'),
        };
      } else if (!_vesperInputFocusLease || !e.data.leaseId
        || e.data.leaseId === _vesperInputFocusLease.leaseId) {
        _vesperInputFocusLease = null;
      }
      return;
    }

    if (e.data?.type === 'VESPER_CLOUD_ACK') {
      confirmarCloudAnswer(e.data.requestId, e.data.__llmPane || 'cloud').catch(() => {});
      return;
    }
    if (e.data?.type === 'VESPER_CLOUD_OUTBOX_SYNC') {
      reenviarCloudOutbox('vesper_requested');
      return;
    }

    if (e.data?.type === 'VESPER_LAB_PREVIEW_FRAME') { syncLabPreviewFrame(e.data); return; }
    if (e.data?.type === 'VESPER_LAB_PREVIEW_SOURCE') { updateLabPreviewSource(e.data); return; }
    if (e.data?.type === 'VESPER_LAB_PREVIEW_INSPECTOR_SELECT') {
      const previewFrame = _labPreviewFrames.get(String(e.data?.previewId || ''));
      previewFrame?.contentWindow?.postMessage({
        type: 'VESPER_COMPONENT_LAB_INSPECTOR_SELECT',
        instanceId: String(e.data?.instanceId || ''),
        editable: e.data?.editable === true,
      }, '*');
      return;
    }
    if (e.data?.type === 'VESPER_LAB_PREVIEW_LAYOUT_APPLY') {
      const previewFrame = _labPreviewFrames.get(String(e.data?.previewId || ''));
      previewFrame?.contentWindow?.postMessage({
        type: 'VESPER_COMPONENT_LAB_LAYOUT_APPLY',
        instanceId: String(e.data?.instanceId || ''),
        offset: e.data?.offset || { x: 0, y: 0 },
        scope: e.data?.scope,
        css: typeof e.data?.css === 'string' ? e.data.css : undefined,
        layoutMode: e.data?.layoutMode,
        layerOrder: e.data?.layerOrder,
      }, '*');
      return;
    }
    if (e.data?.type === 'VESPER_LAB_PREVIEW_PARK') { parkLabPreviews(e.data.labId); return; }
    if (e.data?.type === 'VESPER_LLM_PANES') { syncLlmPanes(e.data.panes, e.data.hidden, e.data.surface); return; }
    if (e.data?.type === 'VESPER_LLM_PANES_PARK') { parkLlmPanes(); return; }
    if (e.data?.type === 'VESPER_NAV_PANES') { _nav?.sync(e.data.panes, e.data.hidden); return; }
    if (e.data?.type === 'VESPER_NAV_PANES_PARK') { _nav?.park(); return; }
    if (e.data?.type === 'VESPER_NAV_ACTION') { _nav?.action(e.data); return; }
    if (e.data?.type === 'VESPER_LLM_RELOAD') {
      const paneId = e.data.id || 'cloud';
      const f = _llmFrames.get(paneId);
      if (f) {
        const url = e.data.url || f.dataset.url;
        safeFramePostMessage({
          type: 'VESPER_CLOUD_RESETTING', reason: 'pane_reload', __llmPane: paneId,
        });
        f.src = 'about:blank';
        setTimeout(() => { if (url && f.isConnected) f.src = url; }, 60);
      }
      return;
    }
    if (e.data?.type === 'VESPER_LLM_WAKE' || e.data?.type === 'VESPER_LLM_SLEEP') {
      const paneId = e.data.id || e.data.__llmPane || 'cloud';
      const f = _llmFrames.get(paneId);
      if (f) {
        f.__vesperForceAwake = e.data.type === 'VESPER_LLM_WAKE';
        applyLlmFrameActivity(f);
      }
      return;
    }
    if (e.data?.type === 'VESPER_LLM_RELOAD_ALL') {
      // Hard reload explícito de la UI: recargar cada pane a su última URL
      // guardada. Un remount normal de la UI NO llega acá — sólo el botón.
      for (const [paneId, f] of _llmFrames) {
        const url = f.dataset.url;
        if (!url || url === 'about:blank') continue;
        safeFramePostMessage({ type: 'VESPER_CLOUD_RESETTING', reason: 'hard_reload', __llmPane: paneId });
        f.src = 'about:blank';
        setTimeout(() => { if (f.isConnected) f.src = url; }, 60);
      }
      return;
    }
    if (e.data?.type === 'VESPER_LLM_MENU_OPEN') {
      openLlmMenu(e.data.anchor, e.data.options, e.data.activeIds || [], e.data.themeMode, e.data.placement, e.data.channel || 'provider', e.data.title || '');
      return;
    }
    if (e.data?.type === 'VESPER_LLM_MENU_CLOSE') { closeLlmMenu(); return; }

    if (e.data?.type === 'VESPER_THEME_TOKENS' || e.data?.type === 'VESPER_THEME_CHANGED') {
      // Guardar el último token y el último trigger es necesario: Settings
      // puede cambiar mientras el proveedor carga, o el iframe puede
      // recrearse después. El bridge reenvía ambos ahora y tras cada load.
      if (e.data.type === 'VESPER_THEME_TOKENS') {
        _vesperThemeTokens = e.data.tokens && typeof e.data.tokens === 'object'
          ? { ...e.data.tokens } : null;
      } else {
        _vesperThemeTrigger = {
          type: 'VESPER_THEME_CHANGED',
          tokens: e.data.tokens && typeof e.data.tokens === 'object' ? { ...e.data.tokens } : null,
          previousAccent: e.data.previousAccent || null,
          triggerId: e.data.triggerId || null,
        };
        if (_vesperThemeTrigger.tokens) _vesperThemeTokens = { ..._vesperThemeTrigger.tokens };
      }
      for (const iframe of _llmFrames.values()) replayVesperThemeTokens(iframe);
      return;
    }

    if (e.data?.type === 'VESPER_OPEN_URL') {
      window.open(e.data.url, '_blank');
      return;
    }

    if (e.data?.type === 'VESPER_EXT_ACK') {
      _log('ack', {});
      stopHelloLoop();
      reenviarCloudOutbox('extension_handshake');
      return;
    }

    if (e.data?.type === 'VESPER_BG_REQUEST') {
      const { id, payload } = e.data;
      _log('bg_request', { id, type: payload?.type, args: Object.keys(payload || {}).join(',') });

      if (payload?.type === 'CLIPBOARD_WRITE') {
        navigator.clipboard.writeText(payload.text || '')
          .then(() => { _log('bg_response', { id, ok: true }); replyToFrame(id, { ok: true }); })
          .catch(err => { _log('bg_response', { id, error: err.message }); replyToFrame(id, { ok: false, error: err.message }); });
        return;
      }

      if (payload?.type === 'CLIPBOARD_READ') {
        navigator.clipboard.readText()
          .then(text => { _log('bg_response', { id, ok: true, len: text.length }); replyToFrame(id, { ok: true, text }); })
          .catch(err => { _log('bg_response', { id, error: err.message }); replyToFrame(id, { ok: false, error: err.message, text: '' }); });
        return;
      }

      _log('bg_forward', { id, type: payload?.type });
      const t0 = Date.now();
      surfaceRoutingContext().then(routing => {
        chrome.runtime.sendMessage({ ...payload, __vesperContext: routing }, (res) => {
          const elapsed = Date.now() - t0;
          const runtimeError = chrome.runtime.lastError?.message;
          const result = res || (runtimeError ? { success: false, error: runtimeError } : res);
          _log('bg_response', { id, elapsed, ok: result?.success, error: result?.error?.slice(0, 100), type: payload?.type });
          replyToFrame(id, result);
        });
      }).catch(err => replyToFrame(id, { success: false, error: err?.message || String(err) }));
    }
  });

  return { startHelloLoop, stopHelloLoop, setServerUrl };
}

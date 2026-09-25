(() => {
  const VESPER_ORIGINS = new Set([
    'http://localhost:7780',
    'http://127.0.0.1:7780',
  ]);
  if (window.top !== window || !VESPER_ORIGINS.has(location.origin)) return;

  const frames = new Map();
  const sources = new Map();
  // Una fuente con renderToken es una operación que alguien está esperando.
  // No puede ser desplazada por el render inicial (token null) mientras el
  // iframe todavía navega; se conserva hasta recibir su ACK exacto.
  const pendingSources = new Map();
  const cleanupTimers = new Map();
  let layer = null;

  // Labs también puede abrirse como pestaña standalone (127.0.0.1:7780),
  // fuera del iframe de vesper-bridge.js. En ese caso este content script es
  // el puente de extensión de la página: publica identidad de routing y
  // reenvía bgRequest() al service worker, igual que el bridge embebido.
  const surface = 'standalone';
  const surfaceInstanceId = (() => {
    const key = 'vesper_standalone_surface_instance_id_v1';
    try {
      let id = sessionStorage.getItem(key);
      if (!id) {
        id = globalThis.crypto?.randomUUID?.() || `standalone-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        sessionStorage.setItem(key, id);
      }
      return id;
    } catch (_) {
      return globalThis.crypto?.randomUUID?.() || `standalone-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
  })();
  let routingContext = {
    surface, surfaceInstanceId, windowId: null, browserInstanceId: null,
  };
  let helloTimer = null;
  let helloAttempts = 0;

  function publishHello() {
    window.postMessage({
      type: 'VESPER_EXT_HELLO',
      extensionId: chrome.runtime.id,
      extensions: ['aihub'],
      caps: ['labPreviewHost', 'navPanes'],
      ...routingContext,
    }, '*');
  }

  async function refreshRoutingContext() {
    const result = await chrome.runtime.sendMessage({ type: 'VESPER_GET_ROUTING_CONTEXT' });
    if (result?.ok !== false) {
      routingContext = {
        ...routingContext,
        browserInstanceId: result?.browserInstanceId || routingContext.browserInstanceId || null,
        windowId: Number.isInteger(result?.windowId) ? result.windowId : routingContext.windowId,
      };
    }
    publishHello();
    return routingContext;
  }

  function startHelloLoop() {
    clearTimeout(helloTimer);
    helloAttempts = 0;
    const tick = () => {
      helloTimer = null;
      helloAttempts += 1;
      refreshRoutingContext().catch(() => publishHello());
      if (helloAttempts < 16) helloTimer = setTimeout(tick, 800);
    };
    tick();
  }

  function stopHelloLoop() {
    clearTimeout(helloTimer);
    helloTimer = null;
  }

  function replyBg(id, result) {
    window.postMessage({ type: 'VESPER_BG_RESPONSE', id, result }, '*');
  }

  function forwardBgRequest(id, payload) {
    refreshRoutingContext().then(context => {
      chrome.runtime.sendMessage({ ...payload, __vesperContext: context }, response => {
        const runtimeError = chrome.runtime.lastError?.message;
        replyBg(id, response || (runtimeError
          ? { success: false, error: runtimeError }
          : { success: false, error: 'Sin respuesta del background de Vesper.' }));
      });
    }).catch(error => {
      replyBg(id, { success: false, error: error?.message || String(error) });
    });
  }

  startHelloLoop();

  // NAVIGATOR-VESPER en pestaña directa: Vesper UI ES el documento top, así que
  // los <iframe> de los paneles van a su propio #nav-layer (2 niveles, sin
  // anidamiento). Misma lógica que en el shell (nav-panes-host.js); mapRect es
  // identidad porque el rect del slot ya está en coords de este documento.
  const nav = globalThis.__vesperNavPanesHost
    ? globalThis.__vesperNavPanesHost({
        send: message => { try { window.postMessage(message, '*'); } catch (_) {} },
        mapRect: r => ({
          left: Number(r?.left) || 0,
          top: Number(r?.top) || 0,
          width: Math.max(0, Number(r?.width) || 0),
          height: Math.max(0, Number(r?.height) || 0),
        }),
      })
    : null;

  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'VESPER_NAV_FRAME_URL') nav?.frameUrl(message.paneId, message.url);
    return undefined;
  });

  function ensureLayer() {
    if (layer?.isConnected) return layer;
    layer = document.createElement('div');
    layer.id = 'vesper-extension-lab-preview-layer';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483000;overflow:hidden;';
    (document.body || document.documentElement).appendChild(layer);
    return layer;
  }

  function deliver(id) {
    const frame = frames.get(id);
    const source = pendingSources.get(id) || sources.get(id);
    if (!frame?.contentWindow || !source) return false;
    try {
      frame.contentWindow.postMessage({ type: 'VESPER_COMPONENT_LAB_PREVIEW', source }, '*');
      return true;
    } catch (_) {
      return false;
    }
  }

  function previewUrl(raw) {
    const value = String(raw || '/ui/labs/apps/style-builder/index.html?preview=component');
    if (/^https?:\/\//i.test(value)) return value;
    return `http://127.0.0.1:7780${value.startsWith('/') ? value : `/${value}`}`;
  }

  function syncFrame(data) {
    const id = String(data?.previewId || '');
    if (!id) return;
    clearTimeout(cleanupTimers.get(id));
    cleanupTimers.delete(id);
    let frame = frames.get(id);
    if (!frame) {
      frame = document.createElement('iframe');
      frame.dataset.vesperPreviewId = id;
      frame.style.cssText = 'position:absolute;border:0;margin:0;background:#fff;pointer-events:auto;z-index:1;';
      frame.addEventListener('load', () => {
        deliver(id);
        setTimeout(() => deliver(id), 120);
      });
      ensureLayer().appendChild(frame);
      frames.set(id, frame);
    }

    frame.dataset.vesperLabId = String(data?.labId || frame.dataset.vesperLabId || '');
    frame.dataset.vesperPreviewSlot = String(data?.slot || frame.dataset.vesperPreviewSlot || 'primary');
    frame.dataset.vesperViewport = String(data?.viewport || frame.dataset.vesperViewport || '100%');
    const rect = data?.rect || {};
    const left = Number(rect.left || 0);
    const top = Number(rect.top || 0);
    const width = Math.max(0, Number(rect.width || 0));
    const height = Math.max(0, Number(rect.height || 0));
    const visible = data?.visible !== false && width > 1 && height > 1;

    // El slot puede ser una miniatura de un viewport lógico mayor (por
    // ejemplo Laptop 1366 dentro de media pantalla). El iframe conserva ese
    // ancho real para que las media queries sean correctas y se escala sólo
    // visualmente hasta el rectángulo reservado por UI Studio.
    const logicalWidth = Math.max(0, Number(data?.logicalWidth || 0));
    const scale = logicalWidth > 0 ? Math.min(1, width / logicalWidth) : 1;
    const renderedWidth = logicalWidth > 0 ? logicalWidth : width;
    const renderedHeight = scale > 0 ? height / scale : height;
    frame.style.left = `${left}px`;
    frame.style.top = `${top}px`;
    frame.style.width = `${renderedWidth}px`;
    frame.style.height = `${renderedHeight}px`;
    frame.style.transformOrigin = 'top left';
    frame.style.transform = scale < 1 ? `scale(${scale})` : 'none';
    frame.style.display = visible ? 'block' : 'none';
    frame.style.pointerEvents = visible ? 'auto' : 'none';
    frame.dataset.vesperVisible = visible ? '1' : '0';
    frame.dataset.vesperLogicalWidth = logicalWidth > 0 ? String(logicalWidth) : '';
    frame.dataset.vesperScale = String(scale);

    if (!visible) {
      const staleFrame = frame;
      cleanupTimers.set(id, setTimeout(() => {
        cleanupTimers.delete(id);
        if (frames.get(id) !== staleFrame || staleFrame.dataset.vesperVisible !== '0') return;
        staleFrame.remove();
        frames.delete(id);
        sources.delete(id);
        pendingSources.delete(id);
      }, 500));
      return;
    }

    const url = previewUrl(data?.url);
    if (frame.dataset.url !== url) {
      frame.dataset.url = url;
      frame.src = url;
    }
  }

  function park(labId) {
    const wanted = String(labId || '');
    for (const frame of frames.values()) {
      if (wanted && frame.dataset.vesperLabId !== wanted) continue;
      frame.style.display = 'none';
      frame.style.pointerEvents = 'none';
    }
  }

  window.addEventListener('message', event => {
    const type = event.data?.type;

    if (event.source === window && type === 'VESPER_EXT_ACK') {
      stopHelloLoop();
      return;
    }

    if (event.source === window && type === 'VESPER_BG_REQUEST') {
      forwardBgRequest(event.data?.id, event.data?.payload || {});
      return;
    }

    if (type === 'VESPER_COMPONENT_LAB_RENDERED') {
      for (const [id, frame] of frames.entries()) {
        if (frame.contentWindow !== event.source) continue;
        const pending = pendingSources.get(id);
        const clearedPending = Boolean(
          pending?.renderToken && pending.renderToken === event.data?.renderToken,
        );
        if (clearedPending) {
          pendingSources.delete(id);
        }
        window.postMessage({
          type: 'VESPER_LAB_PREVIEW_RENDERED',
          labId: frame.dataset.vesperLabId || 'style-builder',
          previewId: id,
          renderToken: event.data?.renderToken || null,
          ok: event.data?.ok !== false,
          error: event.data?.error || null,
        }, '*');
        // Si el editor cambió mientras el ACK estaba pendiente, aplicar ahora
        // la fuente ordinaria más reciente sin perder la confirmación anterior.
        if (clearedPending && sources.get(id) !== pending) deliver(id);
        return;
      }
      return;
    }

    if (type === 'VESPER_COMPONENT_LAB_INSPECTOR') {
      for (const [id, frame] of frames.entries()) {
        if (frame.contentWindow !== event.source) continue;
        window.postMessage({
          type: 'VESPER_LAB_PREVIEW_INSPECTOR',
          labId: frame.dataset.vesperLabId || 'style-builder',
          previewId: id,
          instances: Array.isArray(event.data?.instances) ? event.data.instances : [],
        }, '*');
        return;
      }
      return;
    }

    if (type === 'VESPER_COMPONENT_LAB_INSPECTOR_CLICK') {
      for (const [id, frame] of frames.entries()) {
        if (frame.contentWindow !== event.source) continue;
        window.postMessage({
          type: 'VESPER_LAB_PREVIEW_INSPECTOR_CLICK',
          labId: frame.dataset.vesperLabId || 'style-builder',
          previewId: id,
          instanceId: String(event.data?.instanceId || ''),
        }, '*');
        return;
      }
      return;
    }

    if (type === 'VESPER_COMPONENT_LAB_REPARENTED') {
      for (const [id, frame] of frames.entries()) {
        if (frame.contentWindow !== event.source) continue;
        window.postMessage({
          type: 'VESPER_LAB_PREVIEW_REPARENTED',
          labId: frame.dataset.vesperLabId || 'style-builder',
          previewId: id,
          instanceId: String(event.data?.instanceId || ''),
          newParentId: String(event.data?.newParentId || ''),
          hiddenAfterMove: event.data?.hiddenAfterMove === true,
        }, '*');
        return;
      }
      return;
    }

    if (type === 'VESPER_COMPONENT_LAB_TEXT_EDIT') {
      for (const [id, frame] of frames.entries()) {
        if (frame.contentWindow !== event.source) continue;
        window.postMessage({
          type: 'VESPER_LAB_PREVIEW_TEXT_EDIT',
          labId: frame.dataset.vesperLabId || 'style-builder',
          previewId: id,
          instanceId: String(event.data?.instanceId || ''),
          tagName: String(event.data?.tagName || ''),
          oldText: String(event.data?.oldText || ''),
          newText: String(event.data?.newText || ''),
        }, '*');
        return;
      }
      return;
    }

    if (type === 'VESPER_COMPONENT_LAB_LAYOUT_CHANGE') {
      for (const [id, frame] of frames.entries()) {
        if (frame.contentWindow !== event.source) continue;
        window.postMessage({
          type: 'VESPER_LAB_PREVIEW_LAYOUT_CHANGE',
          labId: frame.dataset.vesperLabId || 'style-builder',
          previewId: id,
          instanceId: String(event.data?.instanceId || ''),
          offset: event.data?.offset || { x: 0, y: 0 },
          scope: event.data?.scope,
          css: typeof event.data?.css === 'string' ? event.data.css : undefined,
        }, '*');
        return;
      }
      return;
    }

    if (type === 'VESPER_COMPONENT_LAB_READY') {
      for (const [id, frame] of frames.entries()) {
        if (frame.contentWindow !== event.source) continue;
        deliver(id);
        return;
      }
      return;
    }

    // En una pestaña Vesper/Labs directa, labs.js publica estos eventos sobre
    // su propio window. No aceptar mensajes homónimos de frames arbitrarios.
    if (event.source !== window) return;

    if (type === 'VESPER_LAB_PREVIEW_FRAME') {
      syncFrame(event.data);
      return;
    }
    if (type === 'VESPER_LAB_PREVIEW_SOURCE') {
      const id = String(event.data?.previewId || '');
      if (!id) return;
      const source = event.data?.source || {};
      sources.set(id, source);
      if (source.renderToken) pendingSources.set(id, source);
      deliver(id);
      return;
    }
    if (type === 'VESPER_LAB_PREVIEW_INSPECTOR_SELECT') {
      const frame = frames.get(String(event.data?.previewId || ''));
      frame?.contentWindow?.postMessage({
        type: 'VESPER_COMPONENT_LAB_INSPECTOR_SELECT',
        instanceId: String(event.data?.instanceId || ''),
        editable: event.data?.editable === true,
      }, '*');
      return;
    }
    if (type === 'VESPER_LAB_PREVIEW_LAYOUT_APPLY') {
      const frame = frames.get(String(event.data?.previewId || ''));
      frame?.contentWindow?.postMessage({
        type: 'VESPER_COMPONENT_LAB_LAYOUT_APPLY',
        instanceId: String(event.data?.instanceId || ''),
        offset: event.data?.offset || { x: 0, y: 0 },
        scope: event.data?.scope,
        css: typeof event.data?.css === 'string' ? event.data.css : undefined,
        layoutMode: event.data?.layoutMode,
        layerOrder: event.data?.layerOrder,
      }, '*');
      return;
    }
    if (type === 'VESPER_LAB_PREVIEW_PARK') { park(event.data?.labId); return; }

    if (type === 'VESPER_NAV_PANES') { nav?.sync(event.data.panes, event.data.hidden); return; }
    if (type === 'VESPER_NAV_PANES_PARK') { nav?.park(); return; }
    if (type === 'VESPER_NAV_ACTION') { nav?.action(event.data); return; }
  });

  window.addEventListener('pagehide', () => {
    stopHelloLoop();
    for (const timer of cleanupTimers.values()) clearTimeout(timer);
    cleanupTimers.clear();
    for (const frame of frames.values()) frame.remove();
    frames.clear();
    sources.clear();
    pendingSources.clear();
    layer?.remove();
    layer = null;
    try { nav?.dispose(); } catch (_) {}
  }, { once: true });
})();

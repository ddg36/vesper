(() => {
  'use strict';

  // Captura de consola/red vía chrome.debugger — solo captura y reenvía, no
  // decide ni guarda nada durable acá (el permiso por dominio y el buffer
  // viven en Vesper: src/db/routes/debug_permisos.py y
  // src/vigilia/debug_capture.py). VESPER/_hdrs ya están definidos en
  // background.js — mismo scope global que endpoint-registry.js, se llaman
  // después de que todo terminó de cargar.

  const attached = new Set(); // tabIds con chrome.debugger.attach activo
  const pending = new Map();  // tabId -> {console:[], network:[]}
  const timers = new Map();   // tabId -> setTimeout handle
  const inFlightNetwork = new Map(); // requestId -> {method, url, ts, status?}

  const FLUSH_MS = 400;
  const FLUSH_MAX = 40;

  function flush(tabId, kind) {
    const queue = pending.get(tabId);
    if (!queue || !queue[kind].length) return;
    const entries = queue[kind].splice(0, queue[kind].length);
    const path = kind === 'console' ? 'console/append' : 'network/append';
    fetch(`${VESPER}/vigilia/debug/${path}`, {
      method: 'POST', headers: _hdrs(), body: JSON.stringify({ tabId, entries }),
    }).catch(() => {});
  }

  function scheduleFlush(tabId) {
    if (timers.has(tabId)) return;
    const timer = setTimeout(() => {
      timers.delete(tabId);
      flush(tabId, 'console');
      flush(tabId, 'network');
    }, FLUSH_MS);
    timers.set(tabId, timer);
  }

  function queueEntry(tabId, kind, entry) {
    let queue = pending.get(tabId);
    if (!queue) { queue = { console: [], network: [] }; pending.set(tabId, queue); }
    queue[kind].push(entry);
    if (queue[kind].length >= FLUSH_MAX) { flush(tabId, kind); return; }
    scheduleFlush(tabId);
  }

  function onEvent(source, method, params) {
    const tabId = source.tabId;
    if (tabId == null || !attached.has(tabId)) return;

    if (method === 'Runtime.consoleAPICalled') {
      const text = (params.args || []).map(a => String(a.value ?? a.description ?? '')).join(' ');
      queueEntry(tabId, 'console', { type: params.type || 'log', text, timestamp: params.timestamp || Date.now() });
      return;
    }
    if (method === 'Runtime.exceptionThrown') {
      const detail = params.exceptionDetails || {};
      const text = detail.exception?.description || detail.text || 'exception';
      queueEntry(tabId, 'console', { type: 'exception', text, timestamp: Date.now() });
      return;
    }
    if (method === 'Network.requestWillBeSent') {
      inFlightNetwork.set(params.requestId, {
        method: params.request?.method || '', url: params.request?.url || '', ts: Date.now(),
      });
      return;
    }
    if (method === 'Network.responseReceived') {
      const req = inFlightNetwork.get(params.requestId);
      if (req) req.status = params.response?.status ?? null;
      return;
    }
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      const req = inFlightNetwork.get(params.requestId);
      inFlightNetwork.delete(params.requestId);
      if (req) {
        queueEntry(tabId, 'network', {
          method: req.method, url: req.url, status: req.status ?? null,
          failed: method === 'Network.loadingFailed', timestamp: req.ts,
        });
      }
    }
  }
  chrome.debugger.onEvent.addListener(onEvent);

  chrome.debugger.onDetach.addListener(source => {
    if (source.tabId != null) attached.delete(source.tabId);
  });

  chrome.tabs.onRemoved.addListener(tabId => {
    attached.delete(tabId);
    pending.delete(tabId);
    const timer = timers.get(tabId);
    if (timer) { clearTimeout(timer); timers.delete(tabId); }
  });

  async function attach(tabId) {
    if (attached.has(tabId)) return { ok: true, alreadyAttached: true };
    try {
      await chrome.debugger.attach({ tabId }, '1.3');
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
    attached.add(tabId);
    try {
      await chrome.debugger.sendCommand({ tabId }, 'Runtime.enable');
      await chrome.debugger.sendCommand({ tabId }, 'Network.enable');
    } catch (_) {
      // El attach ya está hecho; si un dominio falla acá seguimos con lo que sí prendió.
    }
    return { ok: true, alreadyAttached: false };
  }

  async function detach(tabId) {
    if (!attached.has(tabId)) return { ok: true };
    attached.delete(tabId);
    try { await chrome.debugger.detach({ tabId }); } catch (_) {}
    return { ok: true };
  }

  // Runtime.evaluate por CDP, no scripting.executeScript+eval — a diferencia
  // de eval() dentro de una función inyectada (que sigue contando como
  // "unsafe-eval" para el CSP de la propia página), un comando CDP corre a
  // nivel de protocolo de debugger y no está sujeto al script-src de la
  // página. Confirmado en vivo: el patrón anterior fallaba hasta en YouTube.
  async function evaluate(tabId, code) {
    const attachResult = await attach(tabId);
    if (!attachResult.ok) return { ok: false, error: attachResult.error };
    try {
      const result = await chrome.debugger.sendCommand(
        { tabId }, 'Runtime.evaluate',
        { expression: code, returnByValue: true, awaitPromise: true },
      );
      if (result?.exceptionDetails) {
        const detail = result.exceptionDetails;
        return { ok: false, error: detail.exception?.description || detail.text || 'exception' };
      }
      const value = result?.result?.value;
      return { ok: true, value: value === undefined ? '(sin valor)' : value };
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  }

  globalThis.VesperDebugCapture = Object.freeze({
    attach, detach, evaluate, isAttached: tabId => attached.has(tabId),
  });
})();

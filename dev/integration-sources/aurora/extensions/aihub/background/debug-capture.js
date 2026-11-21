(() => {
  'use strict';

  // Captura de consola/red vía chrome.debugger — solo captura y reenvía, no
  // decide ni guarda nada durable acá (el permiso por dominio y el buffer
  // viven en Aurora: src/db/routes/debug_permisos.py y
  // src/vigilia/debug_capture.py). AURORA/_hdrs ya están definidos en
  // background.js — mismo scope global que endpoint-registry.js, se llaman
  // después de que todo terminó de cargar.

  const attached = new Set(); // tabIds con chrome.debugger.attach activo
  const pending = new Map();  // tabId -> {console:[], network:[]}
  const timers = new Map();   // tabId -> setTimeout handle
  const inFlightNetwork = new Map(); // tabId:requestId -> bounded request metadata
  const sending = new Map(); // tabId:kind -> one outstanding flush
  const attaching = new Map(); // tabId -> shared debugger attach promise
  let networkTimer = null;

  const FLUSH_MS = 400;
  const FLUSH_MAX = 40;
  const MAX_PENDING = 100;
  const MAX_TEXT = 2048;
  const MAX_NETWORK = 2048;
  const NETWORK_TTL = 120000;

  async function postDebug(path, data) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      return await fetch(`${AURORA}/vigilia/debug/${path}`, {
        method: 'POST', headers: _hdrs(), body: JSON.stringify(data), signal: controller.signal,
      });
    } finally { clearTimeout(timer); }
  }

  function pruneNetwork() {
    networkTimer = null;
    const cutoff = Date.now() - NETWORK_TTL;
    for (const [key, req] of inFlightNetwork) {
      if (req.ts <= cutoff) inFlightNetwork.delete(key);
    }
    if (inFlightNetwork.size) networkTimer = setTimeout(pruneNetwork, NETWORK_TTL);
  }

  function releaseTab(tabId) {
    attached.delete(tabId);
    pending.delete(tabId);
    if (timers.has(tabId)) clearTimeout(timers.get(tabId));
    timers.delete(tabId);
    for (const [key, req] of inFlightNetwork) {
      if (req.tabId === tabId) inFlightNetwork.delete(key);
    }
    if (!inFlightNetwork.size && networkTimer !== null) {
      clearTimeout(networkTimer);
      networkTimer = null;
    }
    // Release server buffers after earlier append requests settle.
    const active = [...sending].filter(([key]) => key.startsWith(`${tabId}:`)).map(([, value]) => value);
    Promise.allSettled(active).then(() => {
      if (attached.has(tabId)) return;
      return postDebug('release', { tabId });
    }).catch(() => {});
  }

  function flush(tabId, kind) {
    const key = `${tabId}:${kind}`;
    if (sending.has(key)) return;
    const queue = pending.get(tabId);
    if (!queue || !queue[kind].length) return;
    const entries = queue[kind].splice(0, queue[kind].length);
    const path = kind === 'console' ? 'console/append' : 'network/append';
    const request = postDebug(path, { tabId, entries }).catch(() => {}).finally(() => {
      sending.delete(key);
      if (pending.get(tabId)?.[kind].length) scheduleFlush(tabId);
    });
    sending.set(key, request);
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
    if (queue[kind].length > MAX_PENDING) queue[kind].splice(0, queue[kind].length - MAX_PENDING);
    if (queue[kind].length >= FLUSH_MAX) { flush(tabId, kind); return; }
    scheduleFlush(tabId);
  }

  function onEvent(source, method, params) {
    const tabId = source.tabId;
    if (tabId == null || !attached.has(tabId)) return;

    if (method === 'Runtime.consoleAPICalled') {
      const text = (params.args || []).slice(0, 20).map(a => String(a.value ?? a.description ?? '').slice(0, MAX_TEXT)).join(' ').slice(0, MAX_TEXT);
      queueEntry(tabId, 'console', { type: params.type || 'log', text, timestamp: params.timestamp || Date.now() });
      return;
    }
    if (method === 'Runtime.exceptionThrown') {
      const detail = params.exceptionDetails || {};
      const text = String(detail.exception?.description || detail.text || 'exception').slice(0, MAX_TEXT);
      queueEntry(tabId, 'console', { type: 'exception', text, timestamp: Date.now() });
      return;
    }
    if (method === 'Network.requestWillBeSent') {
      const key = `${tabId}:${params.requestId}`;
      inFlightNetwork.delete(key);
      while (inFlightNetwork.size >= MAX_NETWORK) inFlightNetwork.delete(inFlightNetwork.keys().next().value);
      inFlightNetwork.set(key, {
        tabId, method: String(params.request?.method || '').slice(0, 32), url: String(params.request?.url || '').slice(0, MAX_TEXT), ts: Date.now(),
      });
      if (networkTimer === null) networkTimer = setTimeout(pruneNetwork, NETWORK_TTL);
      return;
    }
    if (method === 'Network.responseReceived') {
      const req = inFlightNetwork.get(`${tabId}:${params.requestId}`);
      if (req) req.status = params.response?.status ?? null;
      return;
    }
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      const key = `${tabId}:${params.requestId}`;
      const req = inFlightNetwork.get(key);
      inFlightNetwork.delete(key);
      if (!inFlightNetwork.size && networkTimer !== null) {
        clearTimeout(networkTimer);
        networkTimer = null;
      }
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
    if (source.tabId != null) releaseTab(source.tabId);
  });

  chrome.tabs.onRemoved.addListener(tabId => {
    releaseTab(tabId);
  });

  async function attach(tabId) {
    if (attached.has(tabId)) return { ok: true, alreadyAttached: true };
    if (attaching.has(tabId)) return attaching.get(tabId);
    const request = attachOnce(tabId);
    attaching.set(tabId, request);
    try { return await request; }
    finally { attaching.delete(tabId); }
  }

  async function attachOnce(tabId) {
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
    if (!attached.has(tabId)) { releaseTab(tabId); return { ok: true }; }
    releaseTab(tabId);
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

  globalThis.AuroraDebugCapture = Object.freeze({
    attach, detach, evaluate, isAttached: tabId => attached.has(tabId),
  });
})();

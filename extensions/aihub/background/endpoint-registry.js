(() => {
  'use strict';
  const OFFLINE_RETENTION_MS = 60000;
  const endpoints = new Map();
  const tabProtection = new Map();
  let loaded = false;
  let queue = Promise.resolve();

  // chrome.storage.session reemplazado por el backend real de Vesper — es
  // el mismo principio que el estado de multiparte (ver src/vigilia/router.py,
  // /vigilia/registro/*): la extensión no debe manejar este dato por su
  // cuenta, solo emitirlo y dejar que Vesper lo procese. VESPER/_hdrs ya
  // están definidos en background.js — este archivo se carga vía
  // importScripts ANTES de esa declaración, pero comparten el mismo scope
  // global y estas funciones solo se llaman después de que todo terminó de
  // cargar, así que la referencia resuelve bien en tiempo de ejecución.
  async function load() {
    if (loaded) return;
    let stored = null;
    try {
      const r = await fetch(`${VESPER}/vigilia/registro/leer`, { method: 'POST', headers: _hdrs() });
      if (r.ok) stored = (await r.json())?.registro || null;
    } catch (_) {}
    for (const endpoint of stored?.endpoints || []) if (endpoint?.endpointId) endpoints.set(endpoint.endpointId, endpoint);
    for (const protection of stored?.tabProtection || []) {
      if (Number.isInteger(protection?.tabId)) tabProtection.set(protection.tabId, protection);
    }
    loaded = true;
  }

  async function save() {
    const snapshot = {
      version: 1, updatedAt: Date.now(),
      endpoints: [...endpoints.values()], tabProtection: [...tabProtection.values()],
    };
    try {
      await fetch(`${VESPER}/vigilia/registro/guardar`, {
        method: 'POST', headers: _hdrs(), body: JSON.stringify({ registro: snapshot }),
      });
    } catch (_) {}
    return snapshot;
  }

  function run(task) {
    const execute = async () => { await load(); return task(); };
    queue = queue.then(execute, execute);
    return queue;
  }

    const physicalKey = (tabId, frameId) => `${tabId}:${frameId}`;
  const normalizarConversationKey = raw => {
    const value = String(raw || '').trim();
    if (!value) return '';
    try {
      const url = new URL(value);
      url.hash = '';
      return url.toString();
    } catch (_) { return value; }
  };
  const logicalId = (sender, snapshot) => String(snapshot?.context?.channelId || `tab:${sender.tab?.id}:${Number(sender.frameId || 0)}`);

  const unavailableStates = new Set(['offline', 'discarded', 'frozen']);
  const endpointPersistedShape = endpoint => {
    if (!endpoint) return null;
    const { lastHeartbeat, updatedAt, phase, ...estable } = endpoint;
    return estable;
  };
  const mismoEndpointPersistido = (a, b) => {
    try { return JSON.stringify(endpointPersistedShape(a)) === JSON.stringify(endpointPersistedShape(b)); }
    catch (_) { return false; }
  };

  async function protectTab(tab) {
    if (!tab?.id && tab?.id !== 0) return false;
    let changed = false;
    if (!tabProtection.has(tab.id)) {
      tabProtection.set(tab.id, {
        tabId: tab.id,
        originalAutoDiscardable: tab.autoDiscardable !== false,
        protectedAt: Date.now(),
      });
      changed = true;
    }
    if (tab.autoDiscardable !== false) {
      try { await chrome.tabs.update(tab.id, { autoDiscardable: false }); } catch (_) {}
    }
    return changed;
  }

  async function restoreTabIfUnused(tabId) {
    const active = [...endpoints.values()].some(endpoint =>
      endpoint.tabId === tabId && endpoint.state !== 'offline');
    if (active) return false;
    const protection = tabProtection.get(tabId);
    if (!protection) return false;
    try { await chrome.tabs.update(tabId, { autoDiscardable: protection.originalAutoDiscardable !== false }); } catch (_) {}
    tabProtection.delete(tabId);
    return true;
  }

  async function cleanup() {
    const now = Date.now();
    let changed = false;
    for (const [id, endpoint] of endpoints) {
      if (endpoint.state !== 'offline') continue;
      if (now - Number(endpoint.updatedAt || endpoint.lastHeartbeat || 0) <= OFFLINE_RETENTION_MS) continue;
      endpoints.delete(id);
      changed = true;
    }
    return changed;
  }

  function heartbeat(sender, snapshot, phase = 'heartbeat') {
    // Chrome no puebla sender.tab para content scripts en iframes embebidos
    // dentro de una side panel page (confirmado en vivo) — chrome.tabs.get()/
    // chrome.scripting no pueden funcionar sin tabId ahí, así que ese camino
    // se salta por completo para esos casos y se usa channelId (siempre
    // único por pane, viene del snapshot) como identidad.
    const tieneTab = Number.isInteger(sender.tab?.id);
    const frameId = Number(sender.frameId || 0);
    const context = snapshot?.context || {};
    const unboundEmbeddedFrame = frameId !== 0
      && context.mode !== 'top-level'
      && !context.channelId;
    if (unboundEmbeddedFrame) {
      return release(sender, 'non_conversational_frame').then(() => ({
        ignored: true, reason: 'embedded_without_binding_or_composer',
        physicalKey: tieneTab ? physicalKey(sender.tab.id, frameId) : null,
      }));
    }
    if (!tieneTab && !context.channelId) {
      // Sin pestaña real y sin channelId no hay con qué identificar el
      // endpoint de forma estable — se ignora en vez de registrar basura.
      return Promise.resolve({ ignored: true, reason: 'no_tab_no_channel' });
    }
    return run(async () => {
      let changed = await cleanup();
      const tab = tieneTab ? await chrome.tabs.get(sender.tab.id) : null;
      const endpointId = logicalId(sender, snapshot);
      const previous = endpoints.get(endpointId) || {};
      const state = tab
        ? (tab.discarded ? 'discarded' : tab.frozen ? 'frozen' : (snapshot.state || 'idle'))
        : (snapshot.state || 'idle');
      const endpoint = {
        ...previous,
        endpointId,
        physicalKey: tab ? physicalKey(tab.id, frameId) : `channel:${context.channelId}`,
        windowId: tab?.windowId ?? null, tabId: tab?.id ?? null, frameId,
        providerId: snapshot.adapter, providerVersion: snapshot.version,
                conversationKey: normalizarConversationKey(snapshot.conversation),

        pageTitle: tab ? String(tab.title || '').trim().slice(0, 200) : (previous.pageTitle || ''),
        capabilities: snapshot.capabilities || {},
        surface: context.surface || (frameId === 0 ? 'tab' : 'embedded-unknown'),
        surfaceInstanceId: context.surfaceInstanceId || null,
        paneId: context.paneId || null,
        channelId: context.channelId || null,
        role: context.role || null, runId: context.runId || null,
        mode: context.mode || (frameId === 0 ? 'top-level' : 'embedded'),
        composerReady: snapshot.composerReady === true ? true
          : snapshot.composerReady === false ? false : null,
        state, phase, discarded: !!tab?.discarded, frozen: !!tab?.frozen,
        autoDiscardable: false, lastHeartbeat: Date.now(), updatedAt: Date.now(), offlineReason: null,
      };
      changed = !mismoEndpointPersistido(previous, endpoint) || changed;
      for (const [id, candidate] of endpoints) {
        if (id === endpointId || candidate.state === 'offline') continue;
        if (candidate.physicalKey === endpoint.physicalKey) {
          endpoints.set(id, { ...candidate, state: 'offline', offlineReason: 'rebound', updatedAt: Date.now() });
          changed = true;
          continue;
        }
        // Mismo pane embebido bajo OTRA instancia de superficie = superficie
        // vieja (reload del sidepanel). Sin esto el registro acumulaba un
        // endpoint 'registered' por cada reload -> "Destino ambiguo".
        if (endpoint.paneId && endpoint.mode === 'embedded'
            && candidate.paneId === endpoint.paneId
            && candidate.mode === 'embedded'
            && candidate.surfaceInstanceId !== endpoint.surfaceInstanceId) {
          endpoints.set(id, { ...candidate, state: 'offline', offlineReason: 'surface_superseded', updatedAt: Date.now() });
          changed = true;
        }
      }
      // Refrescar timestamp sólo en memoria. En modo event-driven un ping
      // duplicado no es un cambio de estado y no debe generar otro POST.
      endpoints.set(endpointId, endpoint);
      if (tab) {
        if (await protectTab(tab)) changed = true;
        if (previous.tabId !== undefined && previous.tabId !== tab.id) {
          if (await restoreTabIfUnused(previous.tabId)) changed = true;
        }
      }
      if (changed) await save();
      return endpoint;
    });
  }

  function release(sender, reason = 'pagehide', channelId = null) {
    return run(async () => {
      const tieneTab = Number.isInteger(sender.tab?.id);
      const now = Date.now();
      if (!tieneTab) {
        // Sin pestaña real (pane embebido en un sidepanel): solo se puede
        // dar de baja lo que se identifica por channelId, no por physicalKey.
        let changed = false;
        if (channelId) {
          const endpoint = endpoints.get(channelId);
          if (endpoint && endpoint.state !== 'offline') {
            endpoints.set(channelId, { ...endpoint, state: 'offline', offlineReason: reason, updatedAt: now });
            changed = true;
          }
        }
        if (changed) await save();
        return changed;
      }
      const tabId = sender.tab.id;
      const frameId = Number(sender.frameId || 0);
      const key = physicalKey(tabId, frameId);
      let changed = false;
      for (const [id, endpoint] of endpoints) {
        if (endpoint.physicalKey === key && endpoint.state !== 'offline') {
          endpoints.set(id, { ...endpoint, state: 'offline', offlineReason: reason, updatedAt: now });
          changed = true;
        }
      }
      if (await restoreTabIfUnused(tabId)) changed = true;
      if (changed) await save();
      return changed;
    });
  }

  function list() {
    return run(async () => {
      if (await cleanup()) await save();
      return [...endpoints.values()].sort((a, b) => Number(b.lastHeartbeat || 0) - Number(a.lastHeartbeat || 0));
    });
  }

  function resolve(target) {
    return run(async () => {
      await cleanup();
      const query = typeof target === 'string' ? { endpointId: target } : (target || {});
      const requireComposer = query.requireComposer !== false;
      const keys = [
        'endpointId', 'channelId', 'surface', 'surfaceInstanceId', 'paneId',
        'providerId', 'role', 'runId', 'tabId', 'frameId',
      ];
      const candidates = [...endpoints.values()].filter(endpoint => {
        if (unavailableStates.has(endpoint.state)) return false;
        if (requireComposer && !endpoint.composerReady) return false;
        return keys.every(key => query[key] === undefined || query[key] === null || endpoint[key] === query[key]);
      });
      if (!candidates.length) throw new Error(`Endpoint no disponible: ${query.endpointId || query.channelId || 'consulta sin coincidencias'}`);
      if (candidates.length > 1) {
        // Varios endpoints del MISMO pane (superficies viejas que no se
        // limpiaron): quedarse con el último que dio señales de vida en vez de
        // fallar. Ambigüedad real (panes distintos) sí es error.
        const panes = new Set(candidates.map(e => e.paneId || e.endpointId));
        if (panes.size > 1) {
          throw new Error(`Destino ambiguo: ${candidates.length} endpoints coinciden; usa endpointId.`);
        }
        candidates.sort((a, b) => Number(b.lastHeartbeat || 0) - Number(a.lastHeartbeat || 0));
      }
      return { ...candidates[0] };
    });
  }

  function updateTabState(tabId, changeInfo) {
    return run(async () => {
      const now = Date.now();
      let changed = false;
      for (const [id, endpoint] of endpoints) {
        if (endpoint.tabId !== tabId) continue;
        const discarded = 'discarded' in changeInfo ? !!changeInfo.discarded : !!endpoint.discarded;
        const frozen = 'frozen' in changeInfo ? !!changeInfo.frozen : !!endpoint.frozen;
        const state = discarded ? 'discarded' : frozen ? 'frozen'
          : (endpoint.state === 'discarded' || endpoint.state === 'frozen' ? 'booting' : endpoint.state);
        if (discarded === !!endpoint.discarded && frozen === !!endpoint.frozen && state === endpoint.state) continue;
        endpoints.set(id, { ...endpoint, discarded, frozen, state, updatedAt: now });
        changed = true;
      }
      if (changed) await save();
      return changed;
    });
  }

  function removeTab(tabId) {
    return run(async () => {
      let changed = false;
      for (const [id, endpoint] of endpoints) {
        if (endpoint.tabId === tabId) { endpoints.delete(id); changed = true; }
      }
      if (tabProtection.delete(tabId)) changed = true;
      if (changed) await save();
      return changed;
    });
  }

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if ('discarded' in changeInfo || 'frozen' in changeInfo || 'status' in changeInfo) updateTabState(tabId, changeInfo).catch(() => {});
  });
  chrome.tabs.onRemoved.addListener(tabId => removeTab(tabId).catch(() => {}));

  globalThis.VesperEndpointRegistry = Object.freeze({ heartbeat, release, list, resolve });
})();

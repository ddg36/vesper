(() => {
  'use strict';

  const STORAGE_KEY = 'aurora:session_memory_v1';
  const VERSION = 1;
  const DEFAULT_MAX_ENTRIES = 150;

  function emptyState() {
    return { version: VERSION, tabsByWindow: {}, tabsBySurface: {} };
  }

  function integer(value) {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }

  function cleanRecord(value) {
    const tabId = integer(value?.tabId);
    const windowId = integer(value?.windowId);
    if (tabId === null || windowId === null) return null;
    return { tabId, windowId, updatedAt: Number(value?.updatedAt) || 0 };
  }

  function normalize(value) {
    const next = emptyState();
    if (!value || typeof value !== 'object') return next;
    for (const [key, record] of Object.entries(value.tabsByWindow || {})) {
      const clean = cleanRecord(record);
      if (clean) next.tabsByWindow[String(key)] = clean;
    }
    for (const [key, record] of Object.entries(value.tabsBySurface || {})) {
      const clean = cleanRecord(record);
      if (clean && key) next.tabsBySurface[String(key)] = clean;
    }
    return next;
  }

  function pruneTable(table, maxEntries) {
    const entries = Object.entries(table);
    if (entries.length <= maxEntries) return;
    entries
      .sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0))
      .slice(maxEntries)
      .forEach(([key]) => delete table[key]);
  }

  function viewKey(context = {}) {
    const surface = String(context.surface || 'standalone');
    const instanceId = String(context.surfaceInstanceId || '');
    const browserId = String(context.browserInstanceId || 'browser');
    const windowId = integer(context.windowId);
    if (surface === 'sidepanel' && windowId !== null) {
      return `sidepanel:${browserId}:${windowId}`;
    }
    if (instanceId) return `${surface}:${instanceId}`;
    if (windowId !== null) return `${surface}:${browserId}:${windowId}`;
    return null;
  }

  function create({ storage = globalThis.chrome?.storage?.session, now = () => Date.now(), maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
    let state = emptyState();
    let ready = null;
    let writeQueue = Promise.resolve();

    async function ensure() {
      if (!ready) {
        ready = (async () => {
          if (!storage?.get) return state;
          try {
            const stored = await storage.get([STORAGE_KEY]);
            state = normalize(stored?.[STORAGE_KEY]);
          } catch (_) {
            state = emptyState();
          }
          return state;
        })();
      }
      return ready;
    }

    async function persist() {
      await ensure();
      if (!storage?.set) return;
      const snapshot = JSON.parse(JSON.stringify(state));
      writeQueue = writeQueue
        .catch(() => {})
        .then(() => storage.set({ [STORAGE_KEY]: snapshot }));
      await writeQueue;
    }

    async function rememberTab(tab, context = {}) {
      await ensure();
      const tabId = integer(tab?.id ?? tab?.tabId);
      const windowId = integer(tab?.windowId ?? context.windowId);
      if (tabId === null || windowId === null) return null;
      const record = { tabId, windowId, updatedAt: now() };
      state.tabsByWindow[String(windowId)] = record;
      const surfaceId = String(context.surfaceInstanceId || '');
      if (surfaceId) state.tabsBySurface[surfaceId] = record;
      pruneTable(state.tabsByWindow, maxEntries);
      pruneTable(state.tabsBySurface, maxEntries);
      await persist();
      return { ...record };
    }

    async function getSurfaceTab(surfaceInstanceId) {
      await ensure();
      const record = state.tabsBySurface[String(surfaceInstanceId || '')];
      return record ? { ...record } : null;
    }

    async function getWindowTab(windowId) {
      await ensure();
      const record = state.tabsByWindow[String(integer(windowId))];
      return record ? { ...record } : null;
    }

    async function forgetTab(tabId) {
      await ensure();
      const target = integer(tabId);
      if (target === null) return;
      let changed = false;
      for (const table of [state.tabsByWindow, state.tabsBySurface]) {
        for (const [key, record] of Object.entries(table)) {
          if (record.tabId === target) {
            delete table[key];
            changed = true;
          }
        }
      }
      if (changed) await persist();
    }

    async function forgetWindow(windowId) {
      await ensure();
      const target = integer(windowId);
      if (target === null) return;
      let changed = false;
      if (state.tabsByWindow[String(target)]) {
        delete state.tabsByWindow[String(target)];
        changed = true;
      }
      for (const [key, record] of Object.entries(state.tabsBySurface)) {
        if (record.windowId === target) {
          delete state.tabsBySurface[key];
          changed = true;
        }
      }
      if (changed) await persist();
    }

    async function snapshot() {
      await ensure();
      return JSON.parse(JSON.stringify(state));
    }

    return {
      ensure, rememberTab, getSurfaceTab, getWindowTab,
      forgetTab, forgetWindow, snapshot,
    };
  }

  globalThis.AuroraSessionMemory = Object.freeze({ STORAGE_KEY, create, viewKey });
})();

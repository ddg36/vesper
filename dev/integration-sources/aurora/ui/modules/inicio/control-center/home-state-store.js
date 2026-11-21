import { getJSON, putJSON } from '../../../components/shared/api.js';

export const HOME_STATE_VERSION = 2;
export const HOME_STATE_KEY = 'aurora_home_control_center_state_v1';
export const HOME_OPEN_STRATEGIES = Object.freeze(['current', 'new-tab', 'background']);

const DEFAULT_STATE = Object.freeze({
  version: HOME_STATE_VERSION,
  activeModule: 'search',
  moduleOrder: Object.freeze([]),
  hiddenModules: Object.freeze([]),
  pinnedModules: Object.freeze([]),
  moduleOpenStrategies: Object.freeze({}),
  moduleStates: Object.freeze({}),
});

function clone(value) {
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch (_) {}
  }
  return JSON.parse(JSON.stringify(value));
}

function normalizeOpenStrategies(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const result = {};
  for (const [id, raw] of Object.entries(source)) {
    const moduleId = String(id || '').trim();
    const strategy = String(raw || '').trim();
    if (moduleId && HOME_OPEN_STRATEGIES.includes(strategy)) result[moduleId] = strategy;
  }
  return result;
}

function normalize(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const moduleStates = value.moduleStates && typeof value.moduleStates === 'object' && !Array.isArray(value.moduleStates)
    ? value.moduleStates
    : {};
  return {
    version: HOME_STATE_VERSION,
    activeModule: String(value.activeModule || DEFAULT_STATE.activeModule),
    moduleOrder: Array.isArray(value.moduleOrder) ? [...new Set(value.moduleOrder.map(String))] : [],
    hiddenModules: Array.isArray(value.hiddenModules) ? [...new Set(value.hiddenModules.map(String))] : [],
    pinnedModules: Array.isArray(value.pinnedModules) ? [...new Set(value.pinnedModules.map(String))] : [],
    moduleOpenStrategies: normalizeOpenStrategies(value.moduleOpenStrategies),
    moduleStates: clone(moduleStates),
  };
}

export function createHomeStateStore({ key = HOME_STATE_KEY } = {}) {
  let state = normalize(DEFAULT_STATE);
  let hydrated = false;
  let touching = false;
  const listeners = new Set();

  const emit = (type, detail = {}) => {
    const snapshot = clone(state);
    for (const listener of [...listeners]) {
      try { listener(snapshot, { type, ...detail }); } catch (error) { console.error('[Aurora Home] State listener failed', error); }
    }
  };

  const persist = () => {
    putJSON(`/db/ajustes/${key}`, { valor: JSON.stringify(state) }).catch(() => {});
  };

  const hydrate = async () => {
    try {
      const response = await getJSON(`/db/ajustes/${key}`);
      if (!response?.valor || touching || hydrated) return;
      const next = normalize(JSON.parse(response.valor));
      state = next;
      hydrated = true;
      emit('hydrate');
    } catch (_) {
      hydrated = true;
    }
  };

  const update = (type, producer, detail = {}) => {
    const next = normalize(producer(clone(state)) || state);
    state = next;
    touching = true;
    persist();
    emit(type, detail);
    return clone(state);
  };

  hydrate();

  return Object.freeze({
    snapshot: () => clone(state),

    setActiveModule(id) {
      const nextId = String(id || '').trim();
      if (!nextId || nextId === state.activeModule) return clone(state);
      return update('active-module', current => ({ ...current, activeModule: nextId }), { id: nextId });
    },

    setModuleState(id, value) {
      const moduleId = String(id || '').trim();
      if (!moduleId) throw new TypeError('module id requerido');
      return update('module-state', current => ({
        ...current,
        moduleStates: { ...current.moduleStates, [moduleId]: clone(value) },
      }), { id: moduleId });
    },

    patchModuleState(id, patch) {
      const moduleId = String(id || '').trim();
      if (!moduleId) throw new TypeError('module id requerido');
      const delta = patch && typeof patch === 'object' ? patch : {};
      return update('module-state', current => ({
        ...current,
        moduleStates: {
          ...current.moduleStates,
          [moduleId]: { ...(current.moduleStates[moduleId] || {}), ...clone(delta) },
        },
      }), { id: moduleId });
    },

    getModuleState(id, fallback = null) {
      const value = state.moduleStates[String(id || '')];
      return value === undefined ? clone(fallback) : clone(value);
    },

    setModuleOrder(ids) {
      return update('module-order', current => ({ ...current, moduleOrder: [...new Set((ids || []).map(String))] }));
    },

    setHiddenModules(ids) {
      return update('hidden-modules', current => ({ ...current, hiddenModules: [...new Set((ids || []).map(String))] }));
    },

    setPinnedModules(ids) {
      return update('pinned-modules', current => ({ ...current, pinnedModules: [...new Set((ids || []).map(String))] }));
    },

    setModuleOpenStrategy(id, strategy = 'current') {
      const moduleId = String(id || '').trim();
      const nextStrategy = String(strategy || 'current').trim();
      if (!moduleId) throw new TypeError('module id requerido');
      if (!HOME_OPEN_STRATEGIES.includes(nextStrategy)) throw new TypeError(`estrategia inválida: ${nextStrategy}`);
      return update('module-open-strategy', current => {
        const next = { ...(current.moduleOpenStrategies || {}) };
        if (nextStrategy === 'current') delete next[moduleId];
        else next[moduleId] = nextStrategy;
        return { ...current, moduleOpenStrategies: next };
      }, { id: moduleId, strategy: nextStrategy });
    },

    getModuleOpenStrategy(id) {
      return state.moduleOpenStrategies[String(id || '')] || 'current';
    },

    resetLayout() {
      return update('reset-layout', current => ({
        ...current,
        moduleOrder: [],
        hiddenModules: [],
        pinnedModules: [],
        moduleOpenStrategies: {},
      }));
    },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    reset() {
      state = normalize(DEFAULT_STATE);
      touching = true;
      persist();
      emit('reset');
      return clone(state);
    },
  });
}

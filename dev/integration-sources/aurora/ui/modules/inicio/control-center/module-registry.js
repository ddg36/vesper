const ID_RE = /^[a-z][a-z0-9-]{0,63}$/;

const DEFAULT_CAPABILITIES = Object.freeze({
  multipleInstances: false,
  openInTab: true,
  backgroundable: false,
  draggable: true,
  acceptsDrop: Object.freeze([]),
  provides: Object.freeze([]),
});

function freezeArray(value) {
  return Object.freeze(Array.isArray(value) ? [...value] : []);
}

function normalizeCapabilities(value = {}) {
  return Object.freeze({
    ...DEFAULT_CAPABILITIES,
    ...value,
    acceptsDrop: freezeArray(value.acceptsDrop),
    provides: freezeArray(value.provides),
  });
}

function normalizeModule(definition) {
  if (!definition || typeof definition !== 'object') throw new TypeError('HomeModule debe ser un objeto');
  const id = String(definition.id || '').trim();
  if (!ID_RE.test(id)) throw new TypeError(`HomeModule id inválido: ${id || '(vacío)'}`);
  const title = String(definition.title || '').trim();
  if (!title) throw new TypeError(`HomeModule ${id}: title es obligatorio`);
  if (typeof definition.load !== 'function') throw new TypeError(`HomeModule ${id}: load() es obligatorio`);

  return Object.freeze({
    id,
    title,
    icon: String(definition.icon || 'grid'),
    order: Number.isFinite(definition.order) ? definition.order : 100,
    keepAlive: definition.keepAlive === true,
    keepAliveWhen: typeof definition.keepAliveWhen === 'function' ? definition.keepAliveWhen : null,
    mountPolicy: definition.mountPolicy === 'shared' ? 'shared' : 'instance',
    cachePriority: Number.isFinite(definition.cachePriority) ? definition.cachePriority : 0,
    maxInstances: Math.max(1, Number(definition.maxInstances) || 1),
    idleTimeout: Math.max(0, Number(definition.idleTimeout) || 0),
    capabilities: normalizeCapabilities(definition.capabilities),
    load: definition.load,
    toolbar: typeof definition.toolbar === 'function' ? definition.toolbar : null,
    activity: typeof definition.activity === 'function' ? definition.activity : null,
    resume: typeof definition.resume === 'function' ? definition.resume : null,
    commands: freezeArray(definition.commands),
    shortcuts: freezeArray(definition.shortcuts),
    contextMenu: freezeArray(definition.contextMenu),
    serializeState: typeof definition.serializeState === 'function' ? definition.serializeState : null,
    restoreState: typeof definition.restoreState === 'function' ? definition.restoreState : null,
    metadata: Object.freeze({ ...(definition.metadata || {}) }),
  });
}

export function createModuleRegistry(initialModules = []) {
  const modules = new Map();
  const listeners = new Set();

  const emit = event => {
    for (const listener of [...listeners]) {
      try { listener(event); } catch (error) { console.error('[Aurora Home] ModuleRegistry listener failed', error); }
    }
  };

  const api = Object.freeze({
    register(definition) {
      const module = normalizeModule(definition);
      if (modules.has(module.id)) throw new Error(`HomeModule duplicado: ${module.id}`);
      modules.set(module.id, module);
      emit({ type: 'register', module });
      return module;
    },

    unregister(id) {
      const key = String(id || '');
      const module = modules.get(key) || null;
      if (!module) return false;
      modules.delete(key);
      emit({ type: 'unregister', module });
      return true;
    },

    get(id) {
      return modules.get(String(id || '')) || null;
    },

    has(id) {
      return modules.has(String(id || ''));
    },

    list() {
      return [...modules.values()].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
    },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    clear() {
      if (!modules.size) return;
      const previous = [...modules.values()];
      modules.clear();
      emit({ type: 'clear', modules: previous });
    },
  });

  for (const module of initialModules) api.register(module);
  return api;
}

export const homeModuleRegistry = createModuleRegistry();

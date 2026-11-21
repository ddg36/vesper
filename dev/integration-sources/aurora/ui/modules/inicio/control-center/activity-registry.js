function clone(value) {
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch (_) {}
  }
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function asItems(value) {
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function normalize(item, module) {
  if (!item || typeof item !== 'object') return null;
  const title = String(item.title || '').trim();
  if (!title) return null;
  const moduleId = String(item.moduleId || module?.id || '').trim();
  if (!moduleId) return null;
  const instanceId = String(item.instanceId || '').trim();
  const id = String(item.id || `${moduleId}:${instanceId || title}`).trim();
  return Object.freeze({
    id,
    moduleId,
    instanceId,
    icon: String(item.icon || module?.icon || 'activity'),
    title,
    detail: String(item.detail || '').trim(),
    tone: ['working', 'attention', 'error', 'done', 'info'].includes(item.tone) ? item.tone : 'info',
    priority: Number(item.priority) || 0,
    updatedAt: Number(item.updatedAt) || Date.now(),
    kind: String(item.kind || 'activity'),
    metadata: Object.freeze({ ...(item.metadata || {}) }),
  });
}

export function createActivityRegistry({ registry, instanceManager = null, stateStore = null, context = {} } = {}) {
  if (!registry?.list) throw new TypeError('ActivityRegistry requiere ModuleRegistry');
  let extraContext = { ...(context || {}) };
  const listeners = new Set();
  const unsubs = [];

  const currentContext = () => ({
    ...extraContext,
    registry,
    instanceManager,
    stateStore,
    instances: instanceManager?.list?.() || [],
  });

  const list = ({ limit = 8 } = {}) => {
    const ctx = currentContext();
    const items = [];
    for (const module of registry.list()) {
      if (typeof module.activity !== 'function') continue;
      let produced = [];
      try { produced = asItems(module.activity(ctx)); }
      catch (error) { console.warn(`[Aurora Home] activity provider ${module.id}:`, error); }
      for (const raw of produced) {
        const item = normalize(raw, module);
        if (item) items.push(item);
      }
    }
    return items
      .sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt || a.title.localeCompare(b.title))
      .slice(0, Math.max(0, Number(limit) || 0))
      .map(clone);
  };

  const emit = reason => {
    const snapshot = list();
    for (const listener of [...listeners]) {
      try { listener(snapshot, { reason }); }
      catch (error) { console.error('[Aurora Home] ActivityRegistry listener failed', error); }
    }
  };

  if (instanceManager?.subscribe) unsubs.push(instanceManager.subscribe(() => emit('instances')));
  if (stateStore?.subscribe) unsubs.push(stateStore.subscribe(() => emit('state')));
  if (registry?.subscribe) unsubs.push(registry.subscribe(() => emit('modules')));

  return Object.freeze({
    list,
    setContext(patch = {}) {
      extraContext = { ...extraContext, ...(patch && typeof patch === 'object' ? patch : {}) };
      emit('context');
      return { ...extraContext };
    },
    refresh(reason = 'manual') { emit(reason); return list(); },
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    destroy() {
      for (const off of unsubs.splice(0)) try { off?.(); } catch (_) {}
      listeners.clear();
    },
  });
}

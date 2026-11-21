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
    icon: String(item.icon || module?.icon || 'history'),
    title,
    detail: String(item.detail || '').trim(),
    updatedAt: Number(item.updatedAt) || 0,
    status: String(item.status || '').trim(),
    openStrategy: ['current', 'new-tab', 'background', 'peek'].includes(item.openStrategy) ? item.openStrategy : 'current',
    metadata: Object.freeze({ ...(item.metadata || {}) }),
  });
}

export function createResumeRegistry({ registry, instanceManager = null, stateStore = null, context = {} } = {}) {
  if (!registry?.list) throw new TypeError('ResumeRegistry requiere ModuleRegistry');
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

  const list = ({ limit = 8, excludeInstanceId = '' } = {}) => {
    const ctx = currentContext();
    const items = [];
    for (const module of registry.list()) {
      if (typeof module.resume !== 'function') continue;
      let produced = [];
      try { produced = asItems(module.resume(ctx)); }
      catch (error) { console.warn(`[Aurora Home] resume provider ${module.id}:`, error); }
      for (const raw of produced) {
        const item = normalize(raw, module);
        if (!item || (excludeInstanceId && item.instanceId === excludeInstanceId)) continue;
        items.push(item);
      }
    }
    return items
      .sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title))
      .slice(0, Math.max(0, Number(limit) || 0))
      .map(clone);
  };

  const emit = reason => {
    const snapshot = list();
    for (const listener of [...listeners]) {
      try { listener(snapshot, { reason }); }
      catch (error) { console.error('[Aurora Home] ResumeRegistry listener failed', error); }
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

import { getJSON, putJSON } from '../../../components/shared/api.js';

export const HOME_INSTANCE_VERSION = 1;
export const HOME_INSTANCE_KEY = 'aurora_home_control_center_instances_v1';

function clone(value) {
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch (_) {}
  }
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function normalizeRecord(raw = {}) {
  return {
    id: String(raw.id || ''),
    moduleId: String(raw.moduleId || ''),
    state: raw.state && typeof raw.state === 'object' ? clone(raw.state) : {},
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    lastFocusedAt: Number(raw.lastFocusedAt) || 0,
    status: ['ready', 'background', 'suspended'].includes(raw.status) ? raw.status : 'ready',
  };
}

function randomId(moduleId) {
  const cryptoId = globalThis.crypto?.randomUUID?.();
  return cryptoId ? `${moduleId}:${cryptoId}` : `${moduleId}:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createInstanceManager({
  registry,
  key = HOME_INSTANCE_KEY,
  now = () => Date.now(),
  idFactory = randomId,
} = {}) {
  if (!registry?.get) throw new TypeError('InstanceManager requiere ModuleRegistry');
  const instances = new Map();
  const listeners = new Set();
  let hydrated = false;
  let touching = false;

  const persist = () => {
    putJSON(`/db/ajustes/${key}`, {
      valor: JSON.stringify({
        version: HOME_INSTANCE_VERSION,
        instances: [...instances.values()].map(clone),
      }),
    }).catch(() => {});
  };

  const emit = (type, instance, detail = {}) => {
    const snapshot = clone(instance);
    for (const listener of [...listeners]) {
      try { listener({ type, instance: snapshot, ...detail }); }
      catch (error) { console.error('[Aurora Home] InstanceManager listener failed', error); }
    }
  };

  const hydrate = async () => {
    try {
      const response = await getJSON(`/db/ajustes/${key}`);
      if (!response?.valor || touching || hydrated) return;
      const parsed = JSON.parse(response.valor);
      const records = Array.isArray(parsed?.instances) ? parsed.instances : [];
      const incoming = new Map(records.map(normalizeRecord).filter(record => record.id && record.moduleId).map(record => [record.id, record]));
      const before = JSON.stringify([...instances.values()].map(clone));
      const after = JSON.stringify([...incoming.values()].map(clone));
      if (before === after) { hydrated = true; return; }
      instances.clear();
      for (const [id, record] of incoming) instances.set(id, record);
      hydrated = true;
      emit('external-sync', null, { instances: [...instances.values()].map(clone) });
    } catch (_) {
      hydrated = true;
    }
  };

  hydrate();

  const moduleDefinition = moduleId => {
    const definition = registry.get(moduleId);
    if (!definition) throw new Error(`HomeModule desconocido: ${moduleId}`);
    return definition;
  };

  const recordsFor = moduleId => [...instances.values()]
    .filter(record => record.moduleId === moduleId)
    .sort((a, b) => b.lastFocusedAt - a.lastFocusedAt || b.updatedAt - a.updatedAt || a.createdAt - b.createdAt);

  const saveRecord = (record, type, detail = {}) => {
    record.updatedAt = now();
    instances.set(record.id, record);
    touching = true;
    persist();
    emit(type, record, detail);
    return clone(record);
  };

  const api = {
    get(id) {
      const record = instances.get(String(id || ''));
      return record ? clone(record) : null;
    },

    list(moduleId = '') {
      const records = moduleId ? recordsFor(String(moduleId)) : [...instances.values()];
      return records.map(clone);
    },

    mostRecent(moduleId) {
      return clone(recordsFor(String(moduleId))[0] || null);
    },

    ensure(moduleId, { instanceId = '', state = {}, focus = false } = {}) {
      const definition = moduleDefinition(String(moduleId || ''));
      const requested = String(instanceId || '').trim();
      if (requested) {
        const current = instances.get(requested);
        if (current) {
          if (current.moduleId !== definition.id) throw new Error(`Instancia ${requested} pertenece a ${current.moduleId}`);
          return focus ? api.focus(requested) : clone(current);
        }
      }
      if (definition.capabilities?.multipleInstances !== true) {
        const existing = recordsFor(definition.id)[0];
        if (existing) return focus ? api.focus(existing.id) : clone(existing);
      }
      return api.create(definition.id, { instanceId: requested, state, focus });
    },

    create(moduleId, { instanceId = '', state = {}, focus = true } = {}) {
      const definition = moduleDefinition(String(moduleId || ''));
      const existing = recordsFor(definition.id);
      if (definition.capabilities?.multipleInstances !== true && existing.length) {
        return focus ? api.focus(existing[0].id) : clone(existing[0]);
      }
      if (existing.length >= definition.maxInstances) {
        throw new Error(`${definition.title}: límite de ${definition.maxInstances} instancias alcanzado`);
      }
      const id = String(instanceId || idFactory(definition.id)).trim();
      if (!id) throw new Error('No se pudo crear id de instancia');
      if (instances.has(id)) return focus ? api.focus(id) : api.get(id);
      const timestamp = now();
      const record = normalizeRecord({
        id,
        moduleId: definition.id,
        state,
        createdAt: timestamp,
        updatedAt: timestamp,
        lastFocusedAt: focus ? timestamp : 0,
        status: focus ? 'ready' : 'background',
      });
      return saveRecord(record, 'create', { focus });
    },

    focus(id) {
      const record = instances.get(String(id || ''));
      if (!record) return null;
      record.status = 'ready';
      record.lastFocusedAt = now();
      return saveRecord(record, 'focus');
    },

    background(id) {
      const record = instances.get(String(id || ''));
      if (!record) return null;
      record.status = 'background';
      return saveRecord(record, 'background');
    },

    suspend(id) {
      const record = instances.get(String(id || ''));
      if (!record) return null;
      record.status = 'suspended';
      return saveRecord(record, 'suspend');
    },

    restore(id) {
      const record = instances.get(String(id || ''));
      if (!record) return null;
      record.status = 'ready';
      return saveRecord(record, 'restore');
    },

    setState(id, state) {
      const record = instances.get(String(id || ''));
      if (!record) return null;
      record.state = state && typeof state === 'object' ? clone(state) : {};
      return saveRecord(record, 'state');
    },

    patchState(id, patch) {
      const record = instances.get(String(id || ''));
      if (!record) return null;
      record.state = { ...(record.state || {}), ...(patch && typeof patch === 'object' ? clone(patch) : {}) };
      return saveRecord(record, 'state');
    },

    duplicate(id, { focus = true } = {}) {
      const source = instances.get(String(id || ''));
      if (!source) return null;
      const definition = moduleDefinition(source.moduleId);
      if (definition.capabilities?.multipleInstances !== true) return clone(source);
      const copy = api.create(source.moduleId, { state: clone(source.state), focus });
      emit('duplicate', copy, { sourceId: source.id });
      return copy;
    },

    close(id) {
      const keyId = String(id || '');
      const record = instances.get(keyId);
      if (!record) return false;
      instances.delete(keyId);
      touching = true;
      persist();
      emit('close', record);
      return true;
    },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    sync() { return hydrate(); },

    destroy() {
      listeners.clear();
    },

    snapshot() {
      return { version: HOME_INSTANCE_VERSION, instances: api.list() };
    },
  };

  return Object.freeze(api);
}

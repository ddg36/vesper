const ID_RE = /^[a-z][a-z0-9.-]{0,95}$/;
const STATUSES = new Set(['available', 'unavailable', 'degraded', 'requires-permission']);
const RISKS = new Set(['read', 'write', 'irreversible']);
const ORIGINS = new Set(['local', 'browser', 'cloud', 'aurora']);

const ACTION_ID_RE = /^[a-z][a-z0-9.-]{0,63}$/;

function normalizeAction(definition, capabilityRisk = 'read') {
  if (!definition || typeof definition !== 'object') return null;
  const id = String(definition.id || '').trim();
  const type = String(definition.type || '').trim();
  if (!ACTION_ID_RE.test(id) || !type) return null;
  const risk = RISKS.has(definition.risk) ? definition.risk : capabilityRisk;
  return Object.freeze({
    id,
    type,
    label: String(definition.label || definition.title || id).trim() || id,
    description: String(definition.description || ''),
    risk,
    primary: definition.primary === true,
    payload: Object.freeze(clone(definition.payload && typeof definition.payload === 'object' ? definition.payload : {})),
  });
}

function clone(value) {
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch (_) {}
  }
  return JSON.parse(JSON.stringify(value));
}

function normalize(definition, source = 'runtime') {
  if (!definition || typeof definition !== 'object') throw new TypeError('Capability debe ser un objeto');
  const id = String(definition.id || '').trim();
  if (!ID_RE.test(id)) throw new TypeError(`Capability id inválido: ${id || '(vacío)'}`);
  const title = String(definition.title || '').trim();
  if (!title) throw new TypeError(`Capability ${id}: title es obligatorio`);
  const status = STATUSES.has(definition.status) ? definition.status : definition.available === false ? 'unavailable' : 'available';
  const risk = RISKS.has(definition.risk) ? definition.risk : 'read';
  const origin = ORIGINS.has(definition.origin) ? definition.origin : 'aurora';
  const actions = Object.freeze((Array.isArray(definition.actions) ? definition.actions : [])
    .map(action => normalizeAction(action, risk)).filter(Boolean));
  return Object.freeze({
    id,
    title,
    kind: String(definition.kind || 'tool'),
    status,
    available: status === 'available',
    origin,
    risk,
    detail: String(definition.detail || ''),
    source: String(source || definition.source || 'runtime'),
    metadata: Object.freeze(clone(definition.metadata && typeof definition.metadata === 'object' ? definition.metadata : {})),
    actions,
  });
}

export function createCapabilityRegistry(initial = []) {
  const records = new Map();
  const sources = new Map();
  const listeners = new Set();

  const emit = event => {
    for (const listener of [...listeners]) {
      try { listener(event); } catch (error) { console.error('[Aurora Home] CapabilityRegistry listener failed', error); }
    }
  };

  const rebuildSource = (source, definitions = []) => {
    const sourceId = String(source || 'runtime');
    const previous = sources.get(sourceId) || new Set();
    for (const id of previous) {
      if (records.get(id)?.source === sourceId) records.delete(id);
    }
    const next = new Set();
    for (const definition of definitions || []) {
      const capability = normalize(definition, sourceId);
      records.set(capability.id, capability);
      next.add(capability.id);
    }
    sources.set(sourceId, next);
    emit({ type: 'replace-source', source: sourceId, ids: [...next] });
  };

  const api = Object.freeze({
    register(definition, source = 'runtime') {
      const capability = normalize(definition, source);
      records.set(capability.id, capability);
      const sourceId = capability.source;
      if (!sources.has(sourceId)) sources.set(sourceId, new Set());
      sources.get(sourceId).add(capability.id);
      emit({ type: 'register', capability });
      return capability;
    },

    replaceSource(source, definitions = []) {
      rebuildSource(source, definitions);
      return api.list();
    },

    clearSource(source) {
      rebuildSource(source, []);
    },

    get(id) {
      return records.get(String(id || '')) || null;
    },

    has(id) {
      return records.has(String(id || ''));
    },

    getAction(capabilityId, actionId) {
      const capability = api.get(capabilityId);
      if (!capability) return null;
      return capability.actions.find(action => action.id === String(actionId || '')) || null;
    },

    list({ available, origin, kind } = {}) {
      return [...records.values()]
        .filter(item => available === undefined || item.available === Boolean(available))
        .filter(item => !origin || item.origin === origin)
        .filter(item => !kind || item.kind === kind)
        .sort((a, b) => Number(b.available) - Number(a.available) || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));
    },

    summary() {
      const list = api.list();
      return {
        total: list.length,
        available: list.filter(item => item.available).length,
        unavailable: list.filter(item => !item.available).length,
        byOrigin: Object.fromEntries([...new Set(list.map(item => item.origin))].map(origin => [origin, list.filter(item => item.origin === origin).length])),
      };
    },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });

  if (Array.isArray(initial) && initial.length) rebuildSource('initial', initial);
  return api;
}

export const homeCapabilityRegistry = createCapabilityRegistry();

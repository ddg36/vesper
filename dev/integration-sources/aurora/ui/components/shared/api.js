export const BASE = globalThis.__AURORA_BASE__ || 'http://localhost:7779';

export const hdrs = () => globalThis.__AURORA_HDRS__?.() || { 'Content-Type': 'application/json' };

export async function getJSON(path) {
  const res = await fetch(BASE + path, { headers: hdrs() });
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  return res.json();
}

// Mutaciones serializadas por recurso. Dos acciones dirigidas al mismo path
// conservan el orden en que Aurora las produjo; recursos distintos siguen en
// paralelo. Esto evita el clásico race de persistencia donde un PUT viejo
// termina después que el nuevo y pisa el estado más reciente.
const mutationQueues = new Map();

async function sendJSONNow(method, path, body, options = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: hdrs(),
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: options.signal,
    keepalive: options.keepalive,
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`);
  return res.json();
}

export function sendJSON(method, path, body, options = {}) {
  const verb = String(method || 'POST').toUpperCase();
  const key = String(path || '');
  const previous = mutationQueues.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => sendJSONNow(verb, path, body, options));
  mutationQueues.set(key, current);
  current.finally(() => {
    if (mutationQueues.get(key) === current) mutationQueues.delete(key);
  }).catch(() => {});
  return current;
}

export const postJSON = (path, body, options) => sendJSON('POST', path, body, options);
export const putJSON = (path, body, options) => sendJSON('PUT', path, body, options);
export const patchJSON = (path, body, options) => sendJSON('PATCH', path, body, options);
export const deleteJSON = (path, options) => sendJSON('DELETE', path, undefined, options);

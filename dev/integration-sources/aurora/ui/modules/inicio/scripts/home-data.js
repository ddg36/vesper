import { BASE, hdrs } from '../../../components/shared/api.js';

async function homeJSON(method, path, body, timeout = 6000) {
  const response = await fetch(BASE + path, {
    method,
    headers: hdrs(),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(detail?.detail || `${method} ${path} → ${response.status}`);
  }
  return response.json();
}

export const loadPersonalHome = () => homeJSON('GET', '/home', undefined, 5000);
export const loadHomeCapabilities = () => homeJSON('GET', '/home/capabilities', undefined, 5000);
export const createSessionProfile = data => homeJSON('POST', '/home/profiles', data, 7000);
export const updateSessionProfile = (id, data) => homeJSON('PATCH', `/home/profiles/${encodeURIComponent(id)}`, data, 7000);
export const deleteSessionProfile = id => homeJSON('DELETE', `/home/profiles/${encodeURIComponent(id)}`, undefined, 7000);
export const addShortcut = data => homeJSON('POST', '/home/shortcuts', data);
export const removeShortcut = id => homeJSON('DELETE', `/home/shortcuts/${id}`);
export const addFavorite = data => homeJSON('POST', '/home/favorites', data);
export const removeFavorite = id => homeJSON('DELETE', `/home/favorites/${id}`);
export const addReminder = data => homeJSON('POST', '/home/reminders', data);
export const updateReminder = (id, data) => homeJSON('PATCH', `/home/reminders/${id}`, data);
export const removeReminder = id => homeJSON('DELETE', `/home/reminders/${id}`);
export const registerLauncher = data => homeJSON('POST', '/home/launchers', data);
export const startLauncher = (id, confirmation) => homeJSON('POST', `/home/launchers/${encodeURIComponent(id)}/start`, { confirmation }, 8000);
export const stopLauncher = (id, confirmation) => homeJSON('POST', `/home/launchers/${encodeURIComponent(id)}/stop`, { confirmation }, 8000);
export const loadLauncherLogs = id => homeJSON('GET', `/home/launchers/${encodeURIComponent(id)}/logs`);

export async function browserHomeRequest(payload) {
  const request = globalThis.__aurora_bgRequest;
  if (!request) return { success: false, error: 'Extensión no disponible' };
  let timer;
  try {
    return await Promise.race([
      request(payload),
      new Promise(resolve => { timer = setTimeout(() => resolve({ success: false, error: 'El navegador tardó demasiado en responder' }), 4500); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

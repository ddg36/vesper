// Lightweight capability bridge. Every visual component lives in Vesper UI.
// The bearer session stays in background.js, never in this page or its iframe.
const CHANNEL = 'vesper-browser-v1';
const frame = document.getElementById('vesper-frame');
const connection = document.getElementById('connection');
const connectionText = document.getElementById('connection-text');
const retry = document.getElementById('retry');
const legacyNotice = document.getElementById('legacy-notice');
const legacyMessage = document.getElementById('legacy-message');
const legacyRetry = document.getElementById('legacy-retry');
const LIVE_UI_MIN_VERSION = '0.7.21';
const LEGACY_EDITOR_URL = chrome.runtime.getURL('scratchpad-embed/index.html');
let vesperOrigin = '';
let loading = false;
let frameWatchdog = null;

function supportsLiveUi(version) {
  const parts = String(version || '').match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!parts) return false;
  const actual = parts.slice(1).map(Number);
  const minimum = LIVE_UI_MIN_VERSION.split('.').map(Number);
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== minimum[i]) return actual[i] > minimum[i];
  }
  return true;
}
function showLegacyEditor(reason) {
  clearTimeout(frameWatchdog);
  vesperOrigin = '';
  legacyMessage.textContent = reason;
  legacyNotice.hidden = false;
  frame.src = LEGACY_EDITOR_URL;
  connected(true);
}
function connected(yes, message = '') {
  frame.hidden = !yes;
  connection.hidden = yes;
  connectionText.textContent = message || 'Vesper no está disponible.';
  retry.hidden = yes;
}
function localBase(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
        || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash
        || !Number.isInteger(Number(parsed.port)) || Number(parsed.port) <= 1024) return null;
    return parsed.origin;
  } catch { return null; }
}
async function loadVesper() {
  if (loading) return;
  loading = true;
  clearTimeout(frameWatchdog);
  legacyNotice.hidden = true;
  connected(false, 'Conectando con Vesper…');
  try {
    const response = await chrome.runtime.sendMessage({ type: 'vesper-base-url-get' });
    const base = localBase(response?.url);
    if (!base) throw new Error('Configura una URL local de Vesper en la extensión.');
    const health = await fetch(base + '/health', { cache: 'no-store', credentials: 'omit',
      signal: AbortSignal.timeout(5000) });
    if (!health.ok || !(health.headers.get('content-type') || '').includes('application/json'))
      throw new Error('El puerto seleccionado no responde como Vesper.');
    const status = await health.json();
    if (status?.status !== 'ok') throw new Error('Vesper todavía no está listo.');
    if (!supportsLiveUi(status.version)) {
      showLegacyEditor(`Vesper ${status.version || 'antiguo'}: actualiza a ${LIVE_UI_MIN_VERSION} o posterior para el panel completo. Editor compatible activo.`);
      return;
    }
    vesperOrigin = base;
    frame.src = base + '/?vesper_embed=1';
    connected(false, 'Cargando la interfaz de Vesper…');
    frameWatchdog = setTimeout(() => {
      if (vesperOrigin === base && frame.hidden) {
        showLegacyEditor('La nueva interfaz no respondió. Se ha recuperado el editor compatible. Comprueba tu actualización de Vesper.');
      }
    }, 8500);
  } catch (error) {
    vesperOrigin = '';
    connected(false, error?.message || 'Vesper no responde.');
  } finally { loading = false; }
}
retry.addEventListener('click', () => void loadVesper());
legacyRetry.addEventListener('click', () => void loadVesper());
frame.addEventListener('error', () => connected(false, 'No se pudo cargar la interfaz de Vesper.'));

function reply(id, ok, data, error) {
  if (!vesperOrigin || frame.hidden || !frame.contentWindow) return;
  frame.contentWindow.postMessage({ channel: CHANNEL, kind: 'reply', id, ok, data,
    error: ok ? undefined : String(error?.message || error || 'extension.unavailable'),
    status: ok ? undefined : error?.status }, vesperOrigin);
}
async function browserAction(action, payload) {
  // Localhost alone is not proof of identity. Gate native browser APIs with
  // a revocable extension session verified by this exact Vesper backend.
  if (action !== 'api' && action !== 'pair') {
    const session = await chrome.runtime.sendMessage({ type: 'AURORA_VESPER_SCRATCHPAD_API',
      path: '/auth/me', method: 'GET' });
    if (!session?.ok || session.data?.client !== 'extension') throw new Error('vesper.not_paired');
  }
  if (action === 'api') {
    const path = payload?.path;
    if (typeof path !== 'string' || (!/^\/scratchpad(?:\/|\?|$)/.test(path) && path !== '/auth/me'))
      throw new Error('vesper.forbidden_route');
    const reply = await chrome.runtime.sendMessage({ type: 'AURORA_VESPER_SCRATCHPAD_API', ...payload });
    if (!reply?.ok) { const error = new Error(reply?.error || 'backend.unreachable');
      error.status = reply?.status; throw error; }
    return reply.data;
  }
  if (action === 'pair') {
    const reply = await chrome.runtime.sendMessage({ type: 'AURORA_VESPER_SCRATCHPAD_PAIR', code: payload?.code });
    if (!reply?.ok) throw new Error(reply?.error || 'vesper.invalid_pair_code');
    return { paired: true };
  }
  if (action === 'tabs.list') {
    return (await chrome.tabs.query({ currentWindow: true }))
      .filter(tab => Number.isInteger(tab.id) && /^https?:\/\//.test(tab.url || ''))
      .map(tab => ({ id: tab.id, title: String(tab.title || '').slice(0, 200),
        url: tab.url, active: !!tab.active }));
  }
  if (action === 'tabs.activate' || action === 'capture.page') {
    const tabId = payload?.tabId;
    if (!Number.isInteger(tabId)) throw new Error('Invalid browser tab');
    const tabs = await chrome.tabs.query({ currentWindow: true });
    if (!tabs.some(tab => tab.id === tabId && /^https?:\/\//.test(tab.url || '')))
      throw new Error('The requested browser tab is not available');
    if (action === 'tabs.activate') { await chrome.tabs.update(tabId, { active: true }); return { ok: true }; }
    const captured = await chrome.runtime.sendMessage({ type: 'AURORA_CAPTURE_POPUP_PAGE', tabId });
    if (!captured?.success) throw new Error(captured?.error || 'Capture failed');
    return captured;
  }
  if (action === 'capture.youtube') {
    const tabId = payload?.tabId;
    const validTypes = ['withoutTimestamps', 'withTimestamps', 'markdown',
      'pageNoTranscript', 'commentsOnly', 'fullPage'];
    if (!Number.isInteger(tabId) || !validTypes.includes(payload?.extractionType))
      throw new Error('Invalid YouTube capture');
    const tabs = await chrome.tabs.query({ currentWindow: true });
    if (!tabs.some(tab => tab.id === tabId && /^https:\/\/(?:www\.)?youtube\.com\/watch\?/.test(tab.url || '')))
      throw new Error('Choose a YouTube watch tab in this browser window');
    const result = await chrome.runtime.sendMessage({ type: 'CAPTURE_YOUTUBE', tabId,
      extractionType: payload.extractionType });
    if (!result?.success) throw new Error(result?.error || 'YouTube capture failed');
    return { content: String(result.content || '').slice(0, 500000), success: true };
  }
  if (action === 'downloads.remote') {
    const response = await chrome.runtime.sendMessage({ type: 'AURORA_DL_REMOTE_JOBS' });
    if (!response?.ok) throw new Error(response?.error || 'Remote downloads unavailable');
    return { jobs: (response.data?.remote || []).slice(0, 200).map(job => ({
      id: job.id, name: job.name, status: job.status, source: 'remote',
      downloaded: job.downloaded, total: job.total, error: job.error })),
      error: response.data?.remoteError || '' };
  }
  if (action === 'downloads.action') {
    const source = payload?.source;
    const jobId = payload?.jobId;
    const operation = payload?.operation;
    if (!['remote', 'local'].includes(source)
        || (source === 'local' ? !Number.isInteger(jobId)
          : !(typeof jobId === 'string' || Number.isInteger(jobId)))
        || !['pause', 'resume', 'cancel', 'retry', 'delete'].includes(operation)
        || (source === 'local' && operation === 'retry'))
      throw new Error('Invalid download operation');
    const response = await chrome.runtime.sendMessage({ type: source === 'local'
      ? 'AURORA_DL_LOCAL_CONTROL' : 'AURORA_DL_CONTROL', jobId, action: operation });
    if (!response?.ok) throw new Error(response?.error || 'Download control failed');
    return { ok: true };
  }
  if (action === 'downloads.add-local') {
    const candidate = String(payload?.url || '');
    let url;
    try { url = new URL(candidate); } catch { throw new Error('Invalid download URL'); }
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || candidate.length > 8192)
      throw new Error('Invalid download URL');
    const created = await chrome.runtime.sendMessage({ type: 'AURORA_DL_CREATE', url: url.href });
    if (!created?.ok || !created.data?.id) throw new Error(created?.error || 'Download was not created');
    const added = await chrome.runtime.sendMessage({ type: 'AURORA_DL_LOCAL', id: created.data.id });
    if (!added?.ok) throw new Error(added?.error || 'Local download failed');
    return { ok: true };
  }
  if (action === 'bold.get' || action === 'bold.set') {
    const existing = await chrome.runtime.sendMessage({ type: 'AURORA_ADDONS_GET' });
    if (!existing?.ok) throw new Error('BOLD unavailable');
    const states = existing.states || {};
    if (action === 'bold.set') {
      if (typeof payload?.enabled !== 'boolean') throw new Error('Invalid BOLD state');
      const updated = await chrome.runtime.sendMessage({ type: 'AURORA_ADDONS_SET',
        states: { ...states, boldGreen: payload.enabled } });
      if (!updated?.ok) throw new Error(updated?.error || 'BOLD update failed');
      return { enabled: payload.enabled };
    }
    return { enabled: states.boldGreen !== false };
  }
  if (action === 'downloads.list') {
    const response = await chrome.runtime.sendMessage({ type: 'AURORA_DL_LOCAL_JOBS' });
    if (!response?.ok) throw new Error(response?.error || 'Downloads unavailable');
    return (response.data?.local || []).slice(0, 200).map(job => ({ id: job.id,
      name: job.name, status: job.status, downloaded: job.downloaded, total: job.total }));
  }
  throw new Error('Unknown browser capability');
}
window.addEventListener('message', event => {
  if (!vesperOrigin || event.origin !== vesperOrigin || event.source !== frame.contentWindow) return;
  const msg = event.data;
  if (!msg || msg.channel !== CHANNEL || typeof msg !== 'object') return;
  if (msg.kind === 'ready') {
    clearTimeout(frameWatchdog);
    connected(true);
    frame.contentWindow.postMessage({ channel: CHANNEL, kind: 'init' }, vesperOrigin);
    return;
  }
  if (frame.hidden || msg.kind !== 'request' || !Number.isSafeInteger(msg.id) || msg.id <= 0
      || typeof msg.action !== 'string' || !msg.payload || typeof msg.payload !== 'object') return;
  void browserAction(msg.action, msg.payload).then(result => reply(msg.id, true, result),
    error => reply(msg.id, false, null, error));
});
frame.addEventListener('load', () => {
  if (vesperOrigin && !frame.hidden) frame.contentWindow.postMessage({ channel: CHANNEL, kind: 'init' }, vesperOrigin);
});
void loadVesper();

// Preserve the existing surface heartbeat used by the browser supervisor.
const surfaceId = (() => {
  try {
    const key = 'aurora_surface_instance_id_v1';
    const id = sessionStorage.getItem(key) || crypto.randomUUID();
    sessionStorage.setItem(key, id);
    return id;
  } catch { return 'sidepanel'; }
})();
async function reportSurface(phase) {
  try {
    const current = await chrome.windows.getCurrent({ populate: false });
    await chrome.runtime.sendMessage({
      type: 'AURORA_SURFACE_STATE', surface: 'sidepanel', instanceId: surfaceId,
      windowId: current?.id ?? null, phase,
      visible: document.visibilityState !== 'hidden',
      focused: document.hasFocus(), ts: Date.now(),
    });
  } catch { /* No browser supervisor is required for the live Vesper UI. */ }
}
try {
  const port = chrome.runtime.connect({ name: 'aurora_surface:sidepanel:' + surfaceId });
  port.onDisconnect.addListener(() => {});
} catch {}
queueMicrotask(() => void reportSurface('init'));
window.addEventListener('focus', () => void reportSurface('focus'), true);
window.addEventListener('blur', () => void reportSurface('blur'), true);
window.addEventListener('pagehide', () => void reportSurface('pagehide'));
document.addEventListener('visibilitychange', () => void reportSurface('visibility'));
setInterval(() => void reportSurface('heartbeat'), 60000);

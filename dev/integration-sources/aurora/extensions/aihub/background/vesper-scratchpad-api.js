// The Vesper Scratchpad is rendered in an extension-owned side panel.
// Only this extension page can ask for the paired Vesper note APIs; web pages
// and their content scripts never receive a token or any note data.
const _VESPER_SCRATCHPAD_PANEL_URL = chrome.runtime.getURL('scratchpad-embed/index.html');
const _VESPER_LIVE_PANEL_URL = chrome.runtime.getURL('sidepanel.html');
const _vesperTrustedPanel = sender => sender?.id === chrome.runtime.id &&
  [ _VESPER_SCRATCHPAD_PANEL_URL, _VESPER_LIVE_PANEL_URL ].includes(sender?.url);

async function _openVesperScratchpadPanel(sender) {
  const tabId = sender?.tab?.id;
  if (!Number.isInteger(tabId)) return { ok: false, error: 'No browser tab was provided' };
  if (chrome.sidePanel?.setOptions && chrome.sidePanel?.open) {
    try {
      // Chrome's user gesture is transient. Invoke open() synchronously in
      // the toolbar's message handler, before awaiting setOptions().
      // Options then replace the existing tab-specific side panel content.
      const opening = chrome.sidePanel.open({ tabId });
      await Promise.all([
        opening,
        chrome.sidePanel.setOptions({ tabId, path: 'sidepanel.html', enabled: true }),
      ]);
      return { ok: true, surface: 'sidepanel' };
    } catch (error) {
      console.warn('[Vesper Scratchpad] Side panel unavailable:', error?.message || error);
    }
  }
  // Fallback is still the extension's real editor, never a Vesper URL shortcut.
  await chrome.windows.create({ url: _VESPER_LIVE_PANEL_URL,
    type: 'popup', width: 490, height: 760, focused: true });
  return { ok: true, surface: 'popup' };
}

async function _vesperScratchpadPair(msg, sender) {
  if (!_vesperTrustedPanel(sender)) {
    return { ok: false, status: 403, error: 'vesper.forbidden_sender' };
  }
  const code = typeof msg?.code === 'string' ? msg.code.trim() : '';
  if (!/^[a-z0-9-]{4,64}$/i.test(code)) {
    return { ok: false, status: 400, error: 'vesper.invalid_pair_code' };
  }
  let response;
  try {
    response = await fetch(await _vesperBaseUrl() + '/api/pair/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, label: 'Aurora Scratchpad' }),
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    return { ok: false, status: 503, error: 'backend.unreachable' };
  }
  if (!response.ok) {
    return { ok: false, status: response.status,
      error: response.status === 429 ? 'vesper.pair_rate_limited' : 'vesper.invalid_pair_code' };
  }
  const paired = await response.json().catch(() => null);
  if (paired?.client !== 'extension' || typeof paired?.token !== 'string' || !paired.token) {
    return { ok: false, status: 400, error: 'vesper.incorrect_pair_client' };
  }
  // A single-use, human-approved code grants this extension its own revocable
  // identity. The session secret remains in extension local storage, never UI.
  await chrome.storage.local.set({ vesperUnifiedSessionToken: paired.token });
  await chrome.runtime.sendMessage({ type: 'vesper-reconnect' }).catch(() => {});
  return { ok: true };
}

async function _vesperScratchpadApi(msg, sender) {
  if (!_vesperTrustedPanel(sender)) {
    return { ok: false, status: 403, error: 'vesper.forbidden_sender' };
  }
  const method = String(msg?.method || 'GET').toUpperCase();
  const path = msg?.path;
  if (typeof path !== 'string' || path.length > 400 ||
      !(/^\/scratchpad(?:\/|\?|$)/.test(path) || path === '/auth/me') ||
      !['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ||
      (path === '/auth/me' && method !== 'GET')) {
    return { ok: false, status: 403, error: 'vesper.forbidden_route' };
  }
  const apiBase = await _vesperBaseUrl();
  const endpoint = new URL('/api' + path, apiBase);
  if (endpoint.origin !== apiBase ||
      (!endpoint.pathname.startsWith('/api/scratchpad/') &&
       endpoint.pathname !== '/api/scratchpad' &&
       endpoint.pathname !== '/api/auth/me')) {
    return { ok: false, status: 403, error: 'vesper.forbidden_route' };
  }
  const saved = await chrome.storage.local.get('vesperUnifiedSessionToken');
  const token = saved.vesperUnifiedSessionToken;
  if (typeof token !== 'string' || !token) {
    return { ok: false, status: 401, error: 'vesper.not_paired' };
  }
  if (msg.body != null && (typeof msg.body !== 'string' || msg.body.length > 2 * 1024 * 1024)) {
    return { ok: false, status: 413, error: 'request.too_large' };
  }
  if (msg.bytes != null && (!Array.isArray(msg.bytes) || msg.bytes.length > 8 * 1024 * 1024 ||
      !msg.bytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255))) {
    return { ok: false, status: 413, error: 'request.too_large' };
  }
  const headers = { authorization: 'Bearer ' + token };
  if (msg.body != null) headers['content-type'] = 'application/json';
  const body = Array.isArray(msg.bytes) ? new Uint8Array(msg.bytes)
    : (msg.body == null ? undefined : msg.body);
  let response;
  try {
    response = await fetch(endpoint.href, {
      method, headers, body, cache: 'no-store', signal: AbortSignal.timeout(18000),
    });
  } catch {
    return { ok: false, status: 503, error: 'backend.unreachable' };
  }
  if (response.ok && method === 'GET' && /^\/api\/scratchpad\/files\/[^/]+$/.test(endpoint.pathname)) {
    const type = response.headers.get('content-type')?.split(';')[0] || '';
    if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) {
      return { ok: false, status: 415, error: 'scratchpad.unsupported_image' };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > 8 * 1024 * 1024) {
      return { ok: false, status: 413, error: 'request.too_large' };
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    }
    return { ok: true, data: { src: 'data:' + type + ';base64,' + btoa(binary) } };
  }
  const raw = await response.text();
  let data = null;
  try { data = JSON.parse(raw); } catch { /* Some endpoints return empty or plain text. */ }
  if (!response.ok) {
    return { ok: false, status: response.status,
      error: typeof data?.error === 'string' ? data.error : 'http.' + response.status };
  }
  return { ok: true, data };
}

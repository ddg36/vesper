// Shared connection panel for the toolbar popup and the legacy pairing page.
(() => {
  'use strict';
  const root = document.getElementById('vesper-connection');
  if (!root) return;
  const DEFAULT_API = 'http://127.0.0.1:7785';
  const API_CANDIDATES = ['http://127.0.0.1:7785', 'http://127.0.0.1:7780'];
  let apiBaseCache = null;
  // Vesper Desktop expone su UI+API en 7785 (instalada) o 7780 (dev); la URL
  // puede sobrescribirse desde este panel y se guarda en chrome.storage.local.
  async function apiBase() {
    if (apiBaseCache) return apiBaseCache;
    try {
      const stored = await chrome.storage.local.get('vesperBaseUrl');
      const value = String(stored?.vesperBaseUrl || '').replace(/\/+$/, '');
      if (/^https?:\/\/[^\s/]+$/.test(value)) { apiBaseCache = value; return value; }
    } catch (_) {}
    for (const candidate of API_CANDIDATES) {
      try {
        const response = await fetch(candidate + '/', { cache: 'no-store', signal: AbortSignal.timeout(1200) });
        if (response.status < 500) { apiBaseCache = candidate; return candidate; }
      } catch (_) {}
    }
    apiBaseCache = DEFAULT_API;
    return DEFAULT_API;
  }
  const KEY = 'vesperUnifiedSessionToken';
  const ORIGINS = 'vesperUnifiedAllowedOrigins';
  const ALL = 'vesperUnifiedReadAllTabs';
  const LEGACY_ACTION_ALL = 'vesperUnifiedAllWebTabs';
  const msg = (key, substitutions) => chrome.i18n.getMessage('vesper_connection_' + key, substitutions);
  root.innerHTML = '<section class="vesper-connection-panel"><strong>Vesper Desktop</strong><p id="vc-status" role="status"></p><div class="vc-url-row"><label for="vc-url"></label><input id="vc-url" type="text" spellcheck="false"><button type="button" id="vc-url-save"></button></div><form id="vc-pair"><label for="vc-code"></label><input id="vc-code" type="text" autocomplete="off" spellcheck="false" required><button type="submit" class="primary" id="vc-connect"></button></form><div id="vc-access" hidden><p id="vc-count"></p><select id="vc-origin" aria-label=""></select><div class="vc-row"><button id="vc-allow"></button><button id="vc-revoke"></button></div><button id="vc-all"></button><button id="vc-clear"></button></div><div class="vc-row"><button id="vc-reconnect" hidden></button><button id="vc-forget" hidden></button></div><p id="vc-message" role="status"></p></section>';
  const el = id => document.getElementById('vc-' + id);
  for (const [id, key] of Object.entries({ connect:'connect', allow:'allow', revoke:'revoke', all:'all', clear:'clear', reconnect:'reconnect', forget:'forget' })) el(id).textContent = msg(key);
  document.querySelector('#vc-pair label').textContent = msg('code');
  el('code').placeholder = msg('placeholder');
  el('origin').setAttribute('aria-label', msg('origin'));
  el('url').placeholder = msg('url_placeholder');
  el('url-save').textContent = msg('url_save');
  el('url').previousElementSibling.textContent = msg('url');
  let busy = false;
  let paired = false;
  let allMode = false;
  const setMessage = (key, substitution) => { el('message').textContent = msg(key, substitution); };
  async function refresh() {
    try {
      const [state, storage] = await Promise.all([
        chrome.runtime.sendMessage({ type: 'vesper-status' }),
        chrome.storage.local.get([ORIGINS, ALL])
      ]);
      if (!state || state.error) throw new Error('extension.status_failed');
      paired = Boolean(state?.paired);
      allMode = paired && storage[ALL] !== false;
      el('status').textContent = msg(state?.connected ? 'connected' : paired ? 'offline' : 'unpaired');
      el('pair').hidden = paired;
      el('access').hidden = !paired;
      el('reconnect').hidden = !paired;
      el('forget').hidden = !paired;
      const granted = new Set(Array.isArray(storage[ORIGINS]) ? storage[ORIGINS] : []);
      const origins = [...new Set([...(state.sites || []), ...granted])].sort();
      const selected = el('origin').value;
      const active = state.activeSite ? new URL(state.activeSite).origin : null;
      el('origin').replaceChildren(...origins.map(origin => {
        const option = document.createElement('option');
        option.value = origin;
        option.textContent = origin + (granted.has(origin) ? ' ✓' : '');
        return option;
      }));
      if (origins.includes(selected)) el('origin').value = selected;
      else if (origins.includes(active)) el('origin').value = active;
      el('count').textContent = msg('count', [String(state.authorizedTabs ?? 0), String(state.webTabs ?? 0)]);
      el('allow').disabled = !origins.length || allMode;
      el('revoke').disabled = !origins.length || allMode;
      el('origin').disabled = allMode;
      el('all').hidden = allMode;
      el('clear').hidden = !allMode && !granted.size;
    } catch { el('status').textContent = msg('unavailable'); }
  }
  const saveUrl = async () => {
    const raw = el('url').value.trim();
    if (raw && !/^https?:\/\/[^\s/]+$/.test(raw)) { setMessage('url_invalid'); return; }
    try {
      if (raw) await chrome.storage.local.set({ vesperBaseUrl: raw.replace(/\/+$/, '') });
      else await chrome.storage.local.remove('vesperBaseUrl');
      apiBaseCache = null;
      await chrome.runtime.sendMessage({ type: 'vesper-base-url', url: raw }).catch(() => {});
      setMessage('saved'); await refresh();
    } catch { setMessage('failed'); }
  };
  el('url-save').addEventListener('click', saveUrl);
  el('url').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); saveUrl(); } });
  el('pair').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const code = el('code').value.trim();
    if (!code) return;
    busy = true;
    el('connect').disabled = true;
    try {
      const response = await fetch((await apiBase()) + '/api/pair/redeem', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'omit', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(10000), body: JSON.stringify({ code, label: 'Aurora Hub' })
      });
      if (!response.ok) { setMessage('invalid', String(response.status)); return; }
      const result = await response.json();
      if (result.client !== 'extension' || !result.token) throw new Error('invalid pairing response');
      // Pairing enables observation; do not inherit action grants.
      await chrome.storage.local.set({ [KEY]: result.token, [ORIGINS]: [], [ALL]: true, [LEGACY_ACTION_ALL]: false });
      el('code').value = '';
      await chrome.runtime.sendMessage({ type: 'vesper-reconnect' });
      setMessage('paired');
      await refresh();
      setTimeout(refresh, 1200);
    } catch { setMessage('failed'); }
    finally { busy = false; el('connect').disabled = false; }
  });
  el('allow').addEventListener('click', async () => {
    const origin = el('origin').value;
    if (!paired || allMode || !/^https?:\/\//.test(origin)) return;
    try {
      if (!await chrome.permissions.request({ origins: [origin + '/*'] })) { setMessage('denied'); return; }
      const storage = await chrome.storage.local.get(ORIGINS);
      const origins = Array.isArray(storage[ORIGINS]) ? storage[ORIGINS] : [];
      await chrome.storage.local.set({ [ORIGINS]: [...new Set([...origins, origin])].slice(-64) });
      setMessage('saved'); await refresh();
    } catch { setMessage('failed'); }
  });
  el('revoke').addEventListener('click', async () => {
    const origin = el('origin').value;
    const storage = await chrome.storage.local.get(ORIGINS);
    await chrome.storage.local.set({ [ORIGINS]: (Array.isArray(storage[ORIGINS]) ? storage[ORIGINS] : []).filter(value => value !== origin) });
    await refresh();
  });
  el('all').addEventListener('click', async () => {
    if (!paired || busy) return;
    try {
      // Resume observation after explicit revocation. Browser host restrictions
      // and Vesper's MCP permissions still apply.
      if (!await chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] })) { setMessage('denied'); return; }
      await chrome.storage.local.set({ [ALL]: true });
      setMessage('saved'); await refresh();
    } catch { setMessage('failed'); }
  });
  el('clear').addEventListener('click', async () => {
    await chrome.storage.local.set({ [ALL]: false, [LEGACY_ACTION_ALL]: false, [ORIGINS]: [] });
    await refresh();
  });
  el('reconnect').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'vesper-reconnect' });
    await refresh(); setTimeout(refresh, 1200);
  });
  el('forget').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'vesper-disconnect' });
    setMessage('forgotten'); await refresh();
  });
  void refresh();
  chrome.storage.local.get('vesperBaseUrl').then(stored => {
    el('url').value = stored?.vesperBaseUrl || '';
  }).catch(() => {});
})();

// Aurora Hub owns the Vesper Desktop pairing and capture bridge.
const VESPER_SESSION_STORAGE_KEY = 'vesperUnifiedSessionToken';
(() => {
const KEY = VESPER_SESSION_STORAGE_KEY;
let socket = null;
let acknowledged = false;
let reconnect = null;
let retryMs = 1500;
const commands = new Map();
const workspaceCommands = new Set([
  'workspace_open', 'workspace_tabs', 'workspace_close', 'page_snapshot',
  'page_act', 'page_scroll', 'page_move', 'page_hover', 'page_key',
  'page_navigate', 'page_history', 'page_wait', 'page_screenshot',
  'page_click_xy', 'page_zoom',
]);
const READ_ALL = 'vesperUnifiedReadAllTabs';
const sharedReadCommands = new Set(['page_snapshot', 'page_screenshot']);
const consentedTabCommands = new Set(['inspect_forms', 'fill_form_commit', 'meeting_snapshot',
  'price_extract', 'capture_youtube']);
const cdpReadMethods = new Set(['DOM.getDocument', 'DOM.describeNode', 'DOM.getOuterHTML',
  'DOM.querySelector', 'DOM.querySelectorAll', 'DOMSnapshot.captureSnapshot',
  'Accessibility.getFullAXTree', 'Page.getLayoutMetrics', 'Page.captureScreenshot']);

async function token() {
  const saved = await chrome.storage.local.get(KEY);
  return typeof saved[KEY] === 'string' ? saved[KEY] : '';
}
async function mcpWorkspace(path) {
  if (path !== undefined && path !== null && typeof path !== 'string') {
    return { ok: false, error: 'mcp.workspace_invalid' };
  }
  const secret = await token();
  if (!secret) return { ok: false, error: 'unpaired' };
  const options = {
    headers: { Authorization: 'Bearer ' + secret },
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  };
  if (path !== undefined) {
    options.method = 'PUT';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify({ path });
  }
  const server = await _vesperBaseUrl();
  const response = await fetch(server + '/api/extension/mcp-workspace', options);
  if (response.status === 401 || response.status === 403) return { ok: false, error: 'unpaired' };
  if (response.status === 404) return { ok: false, error: 'unsupported' };
  const data = await response.json();
  if (!response.ok) return { ok: false, error: data.error };
  if (data?.path !== null && typeof data?.path !== 'string') throw new Error('Invalid Vesper workspace response.');
  return { ok: true, data };
}
async function connect() {
  const secret = await token();
  if (!secret || (socket && socket.readyState <= WebSocket.OPEN)) return;
  clearTimeout(reconnect);
  const ws = new WebSocket((await _vesperWsBase()) + '/api/extension/ws?token=' + encodeURIComponent(secret));
  socket = ws;
  acknowledged = false;
  ws.onopen = () => {
    retryMs = 1500;
    ws.send(JSON.stringify({ type: 'EXT_HELLO', product: 'aurora-hub', extensionId: chrome.runtime.id }));
  };
  ws.onmessage = async event => {
    if (socket !== ws) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.type === 'EXT_ACK') {
      acknowledged = true;
    } else if (msg.type === 'EXT_CMD' && typeof msg.id === 'string') {
      if (commands.has(msg.id)) return;
      commands.set(msg.id, true);
      try {
        const data = await execute(msg.cmd, msg.params || {});
        send(ws, { type: 'EXT_RESULT', id: msg.id, ok: true, data });
      } catch (error) {
        send(ws, { type: 'EXT_RESULT', id: msg.id, ok: false,
          error: error?.message || String(error),
          // Preserve the structured browser refusal for Vesper's permission gate.
          data: error instanceof BrowserCommandError ? error.data : null });
      }
      if (commands.size > 100) commands.clear();
    } else if (msg.type === 'EXT_RESULT_ACK') {
      commands.delete(msg.id);
    } else if (msg.type === 'EXT_PONG') {
      // A server heartbeat keeps the connection healthy.
    }
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    acknowledged = false;
    clearTimeout(reconnect);
    reconnect = setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, 30000);
  };
  ws.onerror = () => { try { ws.close(); } catch {} };
}
function send(ws, value) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value));
}
async function execute(cmd, params) {
  if (cmd === 'vesper_agent_deliver') return deliverAgentTask(params);
  if (cmd === 'vesper_cdp_status') {
    return { connected: Boolean(chrome.debugger?.getTargets) };
  }
  if (['vesper_cdp_targets', 'vesper_cdp_call', 'vesper_sidepanel_capture'].includes(cmd)) {
    return cdp(cmd, params);
  }
  if (cmd === 'tabs_access_status') {
    const tabs = (await AuroraLlmWorkspace.personalTabs()).filter(tab => /^https?:\/\//.test(tab.url || ''));
    const allowed = await Promise.all(tabs.map(readSiteAllowed));
    const stored = await chrome.storage.local.get(['vesperUnifiedAllowedOrigins', READ_ALL]);
    const sharing = stored[READ_ALL] !== false ? 'all' :
      (Array.isArray(stored.vesperUnifiedAllowedOrigins) && stored.vesperUnifiedAllowedOrigins.length ? 'sites' : 'none');
    return { webTabs: tabs.length, authorizedTabs: allowed.filter(Boolean).length, sharing };
  }
  if (cmd === 'tabs_list_allowed') {
    const tabs = await AuroraLlmWorkspace.personalTabs();
    const allowed = [];
    for (const tab of tabs) {
      if (await readSiteAllowed(tab)) allowed.push({ id: tab.id, title: tab.title, url: tab.url, windowId: tab.windowId });
    }
    return allowed;
  }
  if (consentedTabCommands.has(cmd)) {
    const tab = await consentedTab(params.tab_id);
    return dispatch(cmd, { ...params, tabId: tab.id, vesperOrigin: new URL(tab.url).origin });
  }
  if (cmd === 'clipboard_read') {
    return dispatch(cmd, {});
  }
  if (cmd !== 'capture_page_context') {
    if (!workspaceCommands.has(cmd) || !/^vesper-[a-z0-9-]{1,64}$/.test(params.owner || '')) {
      throw new Error('Unsupported Vesper workspace command.');
    }
    if (cmd === 'workspace_tabs') {
      const own = await dispatch(cmd, params);
      const shared = (await sharedPersonalTabs()).map(tab => ({
        tabId: tab.id, url: tab.url, title: tab.title || '',
        status: tab.status || '', windowId: tab.windowId, access: 'read',
      }));
      const ids = new Set(own.tabs.map(tab => tab.tabId));
      return { ...own, tabs: [...own.tabs, ...shared.filter(tab => !ids.has(tab.tabId))] };
    }
    const tab = params.tab_id;
    if (cmd.startsWith('page_') || tab != null) {
      if (!Number.isInteger(tab)) throw new Error('Choose a browser tab.');
      if (!await AuroraLlmWorkspace.esPropia(params.owner, tab)) {
        if (!sharedReadCommands.has(cmd)) throw new Error('The tab does not belong to this Vesper workspace.');
        // The existing persistent sharing policy authorizes observation only.
        // Do not adopt, duplicate, navigate or close a personal tab.
        return readSharedTab(tab, () => cmd === 'page_snapshot'
          ? AuroraPageAgent.snapshot(tab) : AuroraPageAgent.capturar(tab));
      }
    }
    return dispatch(cmd, params);
  }
  const tab = await consentedTab(params.tab_id, readSiteAllowed);
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    args: [new URL(tab.url).origin],
    func: origin => {
      if (location.origin !== origin) throw new Error('The page changed before capture.');
      return {
      titulo: document.title,
      url: location.href,
      seleccion: String(window.getSelection() || '').slice(0, 16000),
      contenido: String(document.body?.innerText || '').slice(0, 32000),
      metadata: { description: document.querySelector('meta[name="description"]')?.content || '' }
      };
    }
  });
  return result;
}
class BrowserCommandError extends Error {
  constructor(message, data) {
    super(message);
    this.data = data ?? null;
  }
}
async function dispatch(cmd, params) {
  let result;
  await handleServerCmd({ cmd, params }, (_id, ok, data, error) => { result = { ok, data, error }; });
  if (!result?.ok) throw new BrowserCommandError(result?.error || 'Vesper browser command failed.', result?.data);
  return result.data;
}
async function cdp(cmd, params) {
  if (!/^vesper-[a-z0-9-]{1,64}$/.test(params.owner || '')) throw new Error('Invalid Vesper workspace.');
  const tabs = new Set((await AuroraLlmWorkspace.pestanasDe(params.owner)).map(tab => tab.tabId));
  const shared = new Set((await sharedPersonalTabs()).map(tab => tab.id));
  const discovered = await chrome.debugger.getTargets();
  if (cmd === 'vesper_sidepanel_capture') {
    const ownUrl = chrome.runtime.getURL('sidepanel.html');
    const panels = discovered.filter(target => target.url === ownUrl
      && (!params.target_id || target.id === params.target_id));
    if (panels.length !== 1) throw new Error('Open one Aurora side panel or choose its target.');
    return debugRead({ targetId: panels[0].id }, 'Page.captureScreenshot', { format: 'png' });
  }
  const targets = discovered.filter(target => tabs.has(target.tabId) || (target.type === 'page' && shared.has(target.tabId)));
  if (cmd === 'vesper_cdp_targets') return targets;
  if (!cdpReadMethods.has(params.method)) throw new Error('This CDP method is unavailable in Vesper MCP.');
  const target = targets.find(target => target.id === params.target_id || String(target.tabId) === params.target_id);
  if (!target) throw new Error('Choose a CDP target from this workspace or a shared web tab.');
  const read = () => debugRead({ tabId: target.tabId }, params.method, params.params || {});
  return tabs.has(target.tabId) ? read() : readSharedTab(target.tabId, read);
}
async function debugRead(target, method, args) {
  await chrome.debugger.attach(target, '1.3');
  try { return await chrome.debugger.sendCommand(target, method, args); }
  finally { await chrome.debugger.detach(target).catch(() => {}); }
}
async function deliverAgentTask(params) {
  const url = new URL(params.url);
  if (url.origin !== 'https://chatgpt.com' || !/\/c\/[a-f0-9-]{36}$/.test(url.pathname)) {
    throw new Error('Choose a registered ChatGPT conversation.');
  }
  const candidates = (await AuroraLlmWorkspace.personalTabs()).filter(tab => {
    const candidate = new URL(tab.url || 'https://chatgpt.com/');
    return candidate.origin === url.origin && candidate.pathname.replace(/\/$/, '') === url.pathname;
  });
  if (candidates.length !== 1 || !await siteAllowed(candidates[0])) {
    throw new Error('Open one copy of the conversation and allow its site in Aurora Hub.');
  }
  const target = { urlFragment: 'chatgpt.com', tabId: candidates[0].id, targetUrl: url.origin + url.pathname };
  const [composer, state] = await Promise.all([
    AuroraCdpDeliver.deliver({ ...target, op: 'composer' }),
    AuroraCdpDeliver.deliver({ ...target, op: 'estado' }),
  ]);
  if (!composer?.ok || !state?.ok || String(composer.texto || '').trim() || state.generando) {
    throw new Error('The conversation is busy or has an unsent draft.');
  }
  const sent = await AuroraCdpDeliver.deliverFeedback({ ...target, text: params.text,
    requestId: params.request_id, internal: false });
  if (!sent?.ok) throw new Error(sent?.error || 'The delegated task could not be sent.');
  return { delivered: true };
}
async function siteAllowed(tab) {
  if (!tab?.id || !/^https?:\/\//.test(tab.url || '')) return false;
  const origin = new URL(tab.url).origin;
  const stored = await chrome.storage.local.get(['vesperUnifiedAllowedOrigins', 'vesperUnifiedAllWebTabs']);
  return (stored.vesperUnifiedAllWebTabs === true ||
    (Array.isArray(stored.vesperUnifiedAllowedOrigins) &&
      stored.vesperUnifiedAllowedOrigins.includes(origin))) &&
    await chrome.permissions.contains({ origins: [origin + '/*'] });
}
// Pairing enables web observation by default. An explicit read-scope
// revocation remains effective; browser host permissions are still required.
// The legacy action-consent policy stays separate.
async function readSiteAllowed(tab) {
  if (!acknowledged || !await token() || !tab?.id || !/^https?:\/\//.test(tab.url || '')) return false;
  const origin = new URL(tab.url).origin;
  const stored = await chrome.storage.local.get([READ_ALL, 'vesperUnifiedAllowedOrigins']);
  return (stored[READ_ALL] !== false ||
    (Array.isArray(stored.vesperUnifiedAllowedOrigins) && stored.vesperUnifiedAllowedOrigins.includes(origin))) &&
    await chrome.permissions.contains({ origins: [origin + '/*'] });
}
async function sharedPersonalTabs() {
  const personal = await AuroraLlmWorkspace.personalTabs();
  const allowed = await Promise.all(personal.map(readSiteAllowed));
  return personal.filter((_, index) => allowed[index]);
}
async function readSharedTab(tabId, read) {
  const before = await consentedTab(tabId, readSiteAllowed);
  const result = await read();
  const after = await consentedTab(tabId, readSiteAllowed);
  if (after.url !== before.url) throw new Error('The shared page changed during observation.');
  return result;
}
async function consentedTab(tabId, allowed = siteAllowed) {
  const tab = Number.isInteger(tabId)
    ? await chrome.tabs.get(tabId)
    : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const personal = await AuroraLlmWorkspace.personalTabs();
  if (!personal.some(candidate => candidate.id === tab?.id) || !await allowed(tab)) {
    throw new Error('Allow this personal site in Aurora Hub before using Vesper tools on it.');
  }
  return tab;
}
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('vesper-keepalive', { periodInMinutes: 0.5 });
  void connect();
});
chrome.runtime.onStartup.addListener(() => void connect());
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name !== 'vesper-keepalive') return;
  if (socket?.readyState === WebSocket.OPEN) send(socket, { type: 'EXT_PING', ts: Date.now() });
  else void connect();
});
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg?.type === 'vesper-mcp-workspace') {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return false;
    void mcpWorkspace(msg.path).then(respond, () => respond({ ok: false }));
    return true;
  }
  if (['vesper-status', 'vesper-reconnect', 'vesper-disconnect'].includes(msg?.type) &&
      (sender.id !== chrome.runtime.id ||
        !['popup.html', 'vesper-pair.html'].some(page => sender.url === chrome.runtime.getURL(page)))) {
    return false;
  }
  if (msg?.type === 'vesper-status') {
    void (async () => {
      const secret = await token();
      const tabs = secret ? (await AuroraLlmWorkspace.personalTabs()).filter(tab => /^https?:\/\//.test(tab.url || '')) : [];
      const allowed = await Promise.all(tabs.map(readSiteAllowed));
      respond({ paired: !!secret, connected: acknowledged && socket?.readyState === WebSocket.OPEN,
        sites: [...new Set(tabs.map(tab => new URL(tab.url).origin))],
        activeSite: tabs.find(tab => tab.active)?.url,
        webTabs: tabs.length, authorizedTabs: allowed.filter(Boolean).length });
    })().catch(() => respond({ error: 'extension.status_failed' }));
    return true;
  }
  if (msg?.type === 'vesper-reconnect') {
    acknowledged = false;
    if (socket) { socket.close(); socket = null; }
    void connect().then(() => respond({ ok: true }));
    return true;
  }
  if (msg?.type === 'vesper-base-url-get' && sender?.id === chrome.runtime.id) {
    // La UI embebida (scratchpad) resuelve la URL base de Vesper en vez de hardcodearla.
    void _vesperBaseUrl().then(url => respond({ url }));
    return true;
  }
  if (msg?.type === 'vesper-base-url') {
    // Override explícito de la URL base de Vesper (desde el panel de la extensión).
    _setVesperBaseUrlOverride(typeof msg.url === 'string' ? msg.url : '');
    acknowledged = false;
    if (socket) { socket.close(); socket = null; }
    void connect().then(() => respond({ ok: true }));
    return true;
  }
  if (msg?.type === 'vesper-disconnect') {
    clearTimeout(reconnect);
    if (socket) { socket.close(); socket = null; }
    acknowledged = false;
    void chrome.storage.local.remove([KEY, 'vesperUnifiedAllowedOrigins', 'vesperUnifiedAllWebTabs', READ_ALL]).then(() => respond({ ok: true }));
    return true;
  }
  return false;
});
void connect();

})();

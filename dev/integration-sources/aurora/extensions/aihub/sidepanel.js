// Vesper remains mounted while browser-only tools use their own extension view.
const VESPER_PANEL = chrome.runtime.getURL('scratchpad-embed/index.html');
const frame = document.getElementById('frame');
const browserPanel = document.getElementById('browser-panel');
const browserFrame = document.getElementById('browser-frame');
const browserList = document.getElementById('browser-list');
const browserNotice = document.getElementById('browser-notice');
const vesperBtn = document.getElementById('vesper-mode');
const browserBtn = document.getElementById('browser-mode');
const reloadExtBtn = document.getElementById('reload-ext-btn');
const openPopupBtn = document.getElementById('open-popup-btn');
const toolIds = ['tool-tabs', 'tool-bookmarks', 'tool-capture', 'downloads-toggle-btn'];
const toolPages = { 'tool-capture': 'capture-popup.html', 'downloads-toggle-btn': 'downloads.html' };
let activeMode = 'vesper';
let activeTool = 'tool-tabs';
let listGeneration = 0;
let boldBusy = false;

// Keep Aurora Hub's existing surface-restoration contract without booting the
// legacy Aurora UI or requesting access to any personal browser tab.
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
  } catch { /* The side panel also works without Aurora's legacy supervisor. */ }
}
let surfacePort = null;
if (typeof window !== 'undefined' && chrome.runtime.connect) {
  try {
    surfacePort = chrome.runtime.connect({ name: 'aurora_surface:sidepanel:' + surfaceId });
    surfacePort.onDisconnect.addListener(() => { surfacePort = null; });
  } catch {}
  queueMicrotask(() => void reportSurface('init'));
  window.addEventListener('focus', () => void reportSurface('focus'), true);
  window.addEventListener('blur', () => void reportSurface('blur'), true);
  window.addEventListener('pagehide', () => void reportSurface('pagehide'));
  document.addEventListener('visibilitychange', () => void reportSurface('visibility'));
  setInterval(() => void reportSurface('heartbeat'), 60000);
}

function setMode(mode) {
  activeMode = mode;
  vesperBtn.setAttribute('aria-selected', String(mode === 'vesper'));
  browserBtn.setAttribute('aria-selected', String(mode === 'browser'));
  frame.hidden = mode !== 'vesper';
  browserPanel.hidden = mode !== 'browser';
  if (mode !== 'browser') ++listGeneration;
}

function showVesper() {
  setMode('vesper');
  if (frame.src !== VESPER_PANEL) frame.src = VESPER_PANEL;
}

function showNotice(message) {
  browserNotice.textContent = message;
  browserNotice.hidden = !message;
}

function makeListRow(title, iconId, onClick, active = false) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'item-row';
  row.title = title;
  row.setAttribute('aria-current', String(active));
  const icon = document.getElementById(iconId).querySelector('svg').cloneNode(true);
  icon.setAttribute('aria-hidden', 'true');
  const name = document.createElement('span');
  name.textContent = title;
  row.append(icon, name);
  row.addEventListener('click', onClick);
  return row;
}

async function renderTabs(generation) {
  try {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    if (generation !== listGeneration || activeTool !== 'tool-tabs' || activeMode !== 'browser') return;
    const rows = tabs.filter(tab => Number.isInteger(tab.id)).map(tab =>
      makeListRow(tab.title || tab.url || 'Pestaña', 'tool-tabs', () => {
        chrome.tabs.update(tab.id, { active: true }).catch(error => showNotice(error.message));
      }, Boolean(tab.active)));
    browserList.replaceChildren(...rows);
    showNotice(rows.length ? '' : 'No hay pestañas disponibles.');
  } catch (error) { if (generation === listGeneration) showNotice(error.message || String(error)); }
}

async function renderBookmarks(generation) {
  try {
    const tree = await chrome.bookmarks.getTree();
    if (generation !== listGeneration || activeTool !== 'tool-bookmarks' || activeMode !== 'browser') return;
    const items = [];
    const walk = node => {
      if (items.length >= 100) return;
      if (node.url && /^https?:\/\//i.test(node.url)) items.push(node);
      for (const child of node.children || []) walk(child);
    };
    for (const node of tree) walk(node);
    const rows = items.map(bookmark => makeListRow(bookmark.title || bookmark.url, 'tool-bookmarks',
      () => chrome.tabs.create({ url: bookmark.url }).catch(error => showNotice(error.message))));
    browserList.replaceChildren(...rows);
    showNotice(rows.length ? '' : 'No hay marcadores disponibles.');
  } catch (error) { if (generation === listGeneration) showNotice(error.message || String(error)); }
}

function showTool(id) {
  if (!toolIds.includes(id)) return;
  activeTool = id;
  ++listGeneration;
  for (const tool of toolIds) {
    document.getElementById(tool).setAttribute('aria-selected', String(tool === id));
  }
  showNotice('');
  const page = toolPages[id];
  browserFrame.hidden = !page;
  browserList.hidden = Boolean(page);
  if (page) {
    const src = chrome.runtime.getURL(page);
    if (browserFrame.src !== src) browserFrame.src = src;
  } else if (id === 'tool-tabs') {
    void renderTabs(listGeneration);
  } else if (id === 'tool-bookmarks') {
    void renderBookmarks(listGeneration);
  }
}

async function refreshBold() {
  const response = await chrome.runtime.sendMessage({ type: 'AURORA_ADDONS_GET' });
  if (!response?.ok) throw new Error(response?.error || 'BOLD no disponible');
  const states = response.states || {};
  const enabled = states.boldGreen !== false; // Existing addon default is ON.
  const button = document.getElementById('tool-bold');
  button.setAttribute('aria-pressed', String(enabled));
  button.title = enabled ? 'Desactivar BOLD' : 'Activar BOLD';
  return { states, enabled };
}

async function toggleBold() {
  if (boldBusy) return;
  boldBusy = true;
  const button = document.getElementById('tool-bold');
  button.disabled = true;
  try {
    const { states, enabled } = await refreshBold();
    const result = await chrome.runtime.sendMessage({
      type: 'AURORA_ADDONS_SET', states: { ...states, boldGreen: !enabled },
    });
    if (!result?.ok) throw new Error(result?.error || 'BOLD no se pudo actualizar');
    await refreshBold();
    showNotice('');
  } catch (error) { showNotice(error.message || String(error)); }
  finally { boldBusy = false; button.disabled = false; }
}

function showBrowser() {
  setMode('browser');
  showTool(activeTool);
  void refreshBold().catch(error => showNotice(error.message || String(error)));
}

vesperBtn.addEventListener('click', showVesper);
browserBtn.addEventListener('click', showBrowser);
for (const id of toolIds) {
  document.getElementById(id).addEventListener('click', () => {
    if (activeMode !== 'browser') setMode('browser');
    showTool(id);
  });
}
document.getElementById('tool-bold').addEventListener('click', () => void toggleBold());
openPopupBtn.addEventListener('click', async () => {
  openPopupBtn.disabled = true;
  try { await chrome.action.openPopup(); }
  catch (error) { console.warn('[Vesper] Extension settings:', error); }
  finally { openPopupBtn.disabled = false; }
});
reloadExtBtn.addEventListener('click', async () => {
  reloadExtBtn.disabled = true;
  try {
    const armed = await chrome.runtime.sendMessage({ type: 'AURORA_ARM_EXPLICIT_RELOAD' });
    if (!armed?.ok) throw new Error('Could not save extension reload state');
    chrome.runtime.reload();
  } catch (error) {
    console.warn('[Vesper] Extension reload cancelled:', error?.message || String(error));
    reloadExtBtn.disabled = false;
  }
});

chrome.tabs.onCreated?.addListener(() => {
  if (activeMode === 'browser' && activeTool === 'tool-tabs') showTool(activeTool);
});
chrome.tabs.onRemoved?.addListener(() => {
  if (activeMode === 'browser' && activeTool === 'tool-tabs') showTool(activeTool);
});
chrome.tabs.onActivated?.addListener(() => {
  if (activeMode === 'browser' && activeTool === 'tool-tabs') showTool(activeTool);
});
showVesper();

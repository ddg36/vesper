// Vesper is the default side panel. The legacy Aurora iframe is opt-in only.
const AURORA_URL = 'http://localhost:7779';
const AURORA_UI = AURORA_URL + '/ui/';
const VESPER_PANEL = chrome.runtime.getURL('scratchpad-embed/index.html');
const frame = document.getElementById('frame');
const offline = document.getElementById('offline');
const retryBtn = document.getElementById('retry-btn');
const vesperBtn = document.getElementById('vesper-mode');
const auroraBtn = document.getElementById('aurora-mode');
const reloadExtBtn = document.getElementById('reload-ext-btn');
const openPopupBtn = document.getElementById('open-popup-btn');
let modeGeneration = 0;
let legacyBridgeLoaded = false;
let legacyBridgeLoading = null;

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
  vesperBtn.setAttribute('aria-pressed', String(mode === 'vesper'));
  auroraBtn.setAttribute('aria-pressed', String(mode === 'aurora'));
}
function showVesper() {
  ++modeGeneration;
  setMode('vesper');
  offline.hidden = true;
  if (frame.src !== VESPER_PANEL) frame.src = VESPER_PANEL;
  frame.title = 'Scratchpad de Vesper';
  frame.hidden = false;
}
async function checkAuroraServer() {
  try {
    const response = await fetch(AURORA_URL + '/ping', {
      cache: 'no-store', signal: AbortSignal.timeout(2000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error('No se pudo cargar ' + src));
    document.head.appendChild(script);
  });
}
async function prepareLegacyBridge() {
  if (legacyBridgeLoaded) return;
  if (!legacyBridgeLoading) {
    legacyBridgeLoading = (async () => {
      await loadScript('nav-panes-host.js');
      await loadScript('aurora-bridge.js');
      if (typeof initAuroraBridge !== 'function') throw new Error('Puente de Aurora no disponible.');
      initAuroraBridge(frame, { serverUrl: AURORA_URL, surface: 'sidepanel' });
      legacyBridgeLoaded = true;
    })().catch(error => { legacyBridgeLoading = null; throw error; });
  }
  await legacyBridgeLoading;
}
async function showAurora() {
  const generation = ++modeGeneration;
  setMode('aurora');
  frame.hidden = true;
  offline.hidden = true;
  if (!await checkAuroraServer()) {
    if (generation === modeGeneration) offline.hidden = false;
    return;
  }
  try {
    await prepareLegacyBridge();
    if (generation !== modeGeneration) return;
    frame.title = 'Aurora clásico';
    frame.src = AURORA_UI + '?surface=sidepanel';
    frame.hidden = false;
  } catch (error) {
    console.warn('[Aurora] Legacy panel:', error);
    if (generation === modeGeneration) offline.hidden = false;
  }
}

vesperBtn.addEventListener('click', showVesper);
auroraBtn.addEventListener('click', () => void showAurora());
retryBtn.addEventListener('click', () => void showAurora());
document.getElementById('back-to-vesper').addEventListener('click', showVesper);
document.getElementById('downloads-toggle-btn').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('downloads.html'), active: true })
    .catch(error => console.warn('[Aurora] Downloads:', error));
});
openPopupBtn.addEventListener('click', async () => {
  openPopupBtn.disabled = true;
  try {
    await chrome.action.openPopup();
  } catch (error) {
    console.warn('[Aurora] Popup:', error);
  } finally {
    openPopupBtn.disabled = false;
  }
});
reloadExtBtn.addEventListener('click', async () => {
  reloadExtBtn.disabled = true;
  try {
    const armed = await chrome.runtime.sendMessage({ type: 'AURORA_ARM_EXPLICIT_RELOAD' });
    if (!armed?.ok) throw new Error('No se pudo guardar el estado de recarga en Aurora');
    chrome.runtime.reload();
  } catch (error) {
    console.warn('[Aurora] Reload cancelled:', error?.message || String(error));
    reloadExtBtn.disabled = false;
  }
});
showVesper();

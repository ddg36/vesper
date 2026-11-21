const AURORA_URL = 'http://localhost:7779';
const AURORA_UI  = 'http://localhost:7779/ui/';
const frame   = document.getElementById('frame');
const offline = document.getElementById('offline');
const retryBtn = document.getElementById('retry-btn');
const reloadExtBtn = document.getElementById('reload-ext-btn');
const openPopupBtn = document.getElementById('open-popup-btn');
openPopupBtn.addEventListener('click', async () => {
  openPopupBtn.disabled = true;
  try {
    // The actual popup anchored to the extension icon, not a mini window.
    await chrome.action.openPopup();
  } catch (error) {
    console.warn('[Aurora] pop-up:', error);
  } finally {
    openPopupBtn.disabled = false;
  }
});

reloadExtBtn.addEventListener('click', async () => {
  reloadExtBtn.disabled = true;
  // background captura qué superficies están abiertas ANTES del reload para
  // reabrirlas después (el propio reload dispara el pagehide del sidepanel).
  try {
    const armed = await chrome.runtime.sendMessage({ type: 'AURORA_ARM_EXPLICIT_RELOAD' });
    if (!armed?.ok) throw new Error('No se pudo guardar el estado de recarga en Aurora');
    chrome.runtime.reload();
  } catch (error) {
    console.warn('[Aurora] reload cancelado:', error?.message || String(error));
    reloadExtBtn.disabled = false;
  }
});

document.getElementById('downloads-toggle-btn')?.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('downloads.html'), active: true })
    .catch(error => console.warn('[Aurora] gestor de descargas:', error));
});

const bridge = initAuroraBridge(frame, { serverUrl: AURORA_URL, surface: 'sidepanel' });

async function checkServer() {
  try {
    const r = await fetch(AURORA_URL + '/ping', { signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch { return false; }
}

async function init() {
  const ok = await checkServer();
  if (ok) {
    frame.style.display = 'block';
    offline.classList.remove('show');
    frame.src = AURORA_UI + '?surface=sidepanel';
  } else {
    frame.style.display = 'none';
    offline.classList.add('show');
  }
}

retryBtn.addEventListener('click', init);

init();

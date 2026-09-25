const VESPER_URL = 'http://localhost:7780';
const VESPER_UI  = 'http://localhost:7780/ui/';
const frame   = document.getElementById('frame');
const offline = document.getElementById('offline');
const retryBtn = document.getElementById('retry-btn');
const reloadExtBtn = document.getElementById('reload-ext-btn');

reloadExtBtn.addEventListener('click', async () => {
  reloadExtBtn.disabled = true;
  // background captura qué superficies están abiertas ANTES del reload para
  // reabrirlas después (el propio reload dispara el pagehide del sidepanel).
  try {
    const armed = await chrome.runtime.sendMessage({ type: 'VESPER_ARM_EXPLICIT_RELOAD' });
    if (!armed?.ok) throw new Error('No se pudo guardar el estado de recarga en Vesper');
    chrome.runtime.reload();
  } catch (error) {
    console.warn('[Vesper] reload cancelado:', error?.message || String(error));
    reloadExtBtn.disabled = false;
  }
});

const bridge = initVesperBridge(frame, { serverUrl: VESPER_URL, surface: 'sidepanel' });

async function checkServer() {
  try {
    const r = await fetch(VESPER_URL + '/health', { signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch { return false; }
}

async function init() {
  const ok = await checkServer();
  if (ok) {
    frame.style.display = 'block';
    offline.classList.remove('show');
    frame.src = VESPER_UI + '?surface=sidepanel';
  } else {
    frame.style.display = 'none';
    offline.classList.add('show');
  }
}

retryBtn.addEventListener('click', init);

init();

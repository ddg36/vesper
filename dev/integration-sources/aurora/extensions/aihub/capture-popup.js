(() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  const initialTabId = Number(params.get('tabId'));
  let mode = params.get('mode') === 'youtube' ? 'youtube' : 'page';
  let tabs = [];
  let resultText = '';
  let extension = 'txt';

  const byId = id => document.getElementById(id);
  const tabSelect = byId('tab-select');
  const output = byId('output');
  const capture = byId('capture');
  const status = byId('status');
  const youtubeType = byId('yt-type');
  const isYouTube = url => {
    try {
      const parsed = new URL(url);
      return /(^|\.)youtube\.com$/.test(parsed.hostname) && parsed.pathname === '/watch';
    } catch (_) { return false; }
  };
  const usable = tab => Number.isInteger(tab?.id) && /^https?:\/\//i.test(tab.url || '');
  const selectedTab = () => tabs.find(tab => tab.id === Number(tabSelect.value));
  const setStatus = (message, error = false) => {
    status.textContent = message;
    status.classList.toggle('error', error);
  };
  const clearOutput = () => {
    resultText = '';
    output.value = '';
    byId('count').textContent = 'Sin captura';
    byId('copy').disabled = true;
    byId('save').disabled = true;
  };
  function renderMode() {
    byId('mode-page').setAttribute('aria-pressed', String(mode === 'page'));
    byId('mode-youtube').setAttribute('aria-pressed', String(mode === 'youtube'));
    byId('youtube-options').hidden = mode !== 'youtube';
    capture.querySelector('.capture-label').textContent = mode === 'youtube' ? 'Extraer YouTube' : 'Capturar contenido';
    updateHint();
  }
  function updateHint() {
    const tab = selectedTab();
    byId('tab-hint').textContent = !tab ? 'No hay una página web disponible.' :
      mode === 'youtube' && !isYouTube(tab.url)
        ? 'Elige una pestaña con un vídeo de youtube.com/watch para esta captura.'
        : tab.url;
    capture.disabled = !tab || (mode === 'youtube' && !isYouTube(tab.url));
  }
  async function refreshTabs() {
    const previous = Number(tabSelect.value);
    const found = (await chrome.tabs.query({})).filter(usable);
    tabs = found.sort((a, b) => Number(b.active) - Number(a.active));
    tabSelect.replaceChildren();
    for (const tab of tabs) {
      const option = document.createElement('option');
      option.value = String(tab.id);
      option.textContent = (tab.title || 'Sin título').slice(0, 85) + ' · ' + new URL(tab.url).hostname;
      tabSelect.appendChild(option);
    }
    const candidate = [previous, initialTabId, tabs.find(t => t.active)?.id, tabs[0]?.id]
      .find(id => tabs.some(t => t.id === id));
    if (candidate != null) tabSelect.value = String(candidate);
    updateHint();
  }
  function setBusy(busy) {
    byId('refresh-tabs').disabled = busy;
    tabSelect.disabled = busy;
    youtubeType.disabled = busy;
    byId('mode-page').disabled = busy;
    byId('mode-youtube').disabled = busy;
    if (busy) capture.disabled = true;
    else updateHint();
  }
  async function runCapture() {
    const tab = selectedTab();
    if (!tab) { setStatus('Selecciona primero una pestaña web.', true); return; }
    clearOutput();
    setBusy(true);
    setStatus(mode === 'youtube' ? 'Extrayendo información de YouTube…' : 'Leyendo contenido visible…');
    try {
      const response = mode === 'youtube'
        ? await chrome.runtime.sendMessage({
          type: 'CAPTURE_YOUTUBE', tabId: tab.id, windowId: tab.windowId,
          extractionType: youtubeType.value,
        })
        : await chrome.runtime.sendMessage({ type: 'AURORA_CAPTURE_POPUP_PAGE', tabId: tab.id });
      if (!response?.success) throw new Error(response?.error || 'La captura no devolvió contenido.');
      if (mode === 'youtube') {
        resultText = String(response.content || '');
        extension = youtubeType.value === 'markdown' ? 'md' : 'txt';
      } else {
        resultText = '# ' + (response.titulo || tab.title || 'Página') + '\n' +
          (response.url || tab.url) + '\n\n' + (response.contenido || '') +
          (response.seleccion ? '\n\n--- Selección ---\n' + response.seleccion : '');
        extension = 'txt';
      }
      if (!resultText.trim()) throw new Error('La página no contiene texto extraíble.');
      output.value = resultText;
      byId('count').textContent = resultText.length.toLocaleString('es') + ' caracteres';
      byId('copy').disabled = false;
      byId('save').disabled = false;
      setStatus(response.contenido_truncado ? 'Captura lista (texto limitado a 50 000 caracteres).' : 'Captura lista. Puedes copiarla o guardarla.');
    } catch (error) {
      setStatus(error?.message || 'No se pudo realizar la captura.', true);
    } finally {
      setBusy(false);
    }
  }
  byId('mode-page').addEventListener('click', () => {
    mode = 'page'; clearOutput(); renderMode();
  });
  byId('mode-youtube').addEventListener('click', () => {
    mode = 'youtube'; clearOutput(); renderMode();
  });
  tabSelect.addEventListener('change', () => { clearOutput(); updateHint(); });
  byId('refresh-tabs').addEventListener('click', () =>
    refreshTabs().catch(error => setStatus(error?.message || String(error), true)));
  capture.addEventListener('click', runCapture);
  byId('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(resultText);
      setStatus('Contenido copiado al portapapeles.');
    } catch (error) { setStatus(error?.message || 'No se pudo copiar.', true); }
  });
  byId('save').addEventListener('click', () => {
    if (!resultText) return;
    const file = new Blob([resultText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const tab = selectedTab();
    const stem = (tab?.title || 'captura-aurora').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 70) || 'captura-aurora';
    const link = document.createElement('a');
    link.href = url;
    link.download = stem + '.' + extension;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setStatus('Archivo preparado para guardar.');
  });
  renderMode();
  refreshTabs().catch(error => setStatus(error?.message || String(error), true));
})();

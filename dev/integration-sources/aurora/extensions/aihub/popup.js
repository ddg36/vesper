(() => {
  'use strict';

  const version = document.getElementById('version');
  const status = document.getElementById('status');
  const open = document.getElementById('open');
  const reload = document.getElementById('reload');
  const vesperLink = document.getElementById('vesper-link');
  const workspaceToggle = document.getElementById('mcp-workspace-toggle');
  const workspaceForm = document.getElementById('mcp-workspace');
  const workspaceFields = document.getElementById('mcp-workspace-fields');
  const workspacePath = document.getElementById('mcp-workspace-path');
  const workspaceReset = document.getElementById('mcp-workspace-reset');
  const workspaceStatus = document.getElementById('mcp-workspace-status');
  const workspaceMessage = key => chrome.i18n.getMessage('mcp_workspace_' + key);
  for (const node of document.querySelectorAll('[data-workspace-message]')) {
    node.textContent = chrome.i18n.getMessage(node.dataset.workspaceMessage);
  }

  async function updateWorkspace(path) {
    const reading = path === undefined;
    const message = { type: 'vesper-mcp-workspace' };
    if (!reading) message.path = path;
    workspaceToggle.disabled = true;
    workspaceFields.disabled = true;
    workspaceStatus.textContent = workspaceMessage(reading ? 'loading' : 'saving');
    try {
      const result = await chrome.runtime.sendMessage(message);
      if (!result?.ok) {
        const error = {
          'mcp.workspace_invalid': 'invalid',
          'unpaired': 'unpaired',
          'unsupported': 'unsupported',
        }[result?.error];
        workspaceStatus.textContent = workspaceMessage(error || 'failed');
        return;
      }
      workspacePath.value = result.data.path ?? '';
      workspaceReset.disabled = result.data.path === null;
      workspaceStatus.textContent = workspaceMessage(result.data.available === false
        ? 'invalid' : result.data.path === null ? 'default' : reading ? 'current' : 'saved');
      workspaceFields.disabled = false;
      if (reading) workspacePath.focus();
    } catch {
      workspaceStatus.textContent = workspaceMessage('failed');
    } finally {
      workspaceToggle.disabled = false;
      if (!reading) workspaceFields.disabled = false;
    }
  }

  workspaceToggle.addEventListener('click', () => {
    workspaceForm.hidden = !workspaceForm.hidden;
    workspaceToggle.setAttribute('aria-expanded', String(!workspaceForm.hidden));
    if (!workspaceForm.hidden) void updateWorkspace();
  });
  workspaceForm.addEventListener('submit', event => {
    event.preventDefault();
    void updateWorkspace(workspacePath.value);
  });
  workspaceReset.addEventListener('click', () => void updateWorkspace(null));

  const chooseDownload = document.getElementById('choose-download');
  const chooseKey = 'aurora_download_destinations_enabled';
  const destinationKey = 'aurora_download_destination';
  const destinations = document.getElementById('download-destinations');
  const choices = [...document.querySelectorAll('input[name="download-destination"]')];
  chrome.storage.local.get([chooseKey, destinationKey]).then(s => {
    chooseDownload.checked = !!s[chooseKey];
    destinations.hidden = !chooseDownload.checked;
    const selected = ['ask', 'local', 'remote'].includes(s[destinationKey]) ? s[destinationKey] : 'ask';
    const radio = choices.find(choice => choice.value === selected);
    if (radio) radio.checked = true;
  });
  chooseDownload.addEventListener('change', async () => {
    await chrome.storage.local.set({ [chooseKey]: chooseDownload.checked });
    destinations.hidden = !chooseDownload.checked;
    setStatus(chooseDownload.checked ? 'Intercepción activada. Pegar enlaces manualmente también funciona.' : 'Intercepción apagada. La descarga manual por enlace sigue disponible.');
  });
  for (const choice of choices) {
    choice.addEventListener('change', async () => {
      if (!choice.checked) return;
      await chrome.storage.local.set({ [destinationKey]: choice.value });
      setStatus(choice.value === 'remote' ? 'Destino preferido: PC remota.' :
        choice.value === 'local' ? 'Destino preferido: laptop Windows.' :
        'Destino: preguntar cada vez.');
    });
  }

  document.getElementById('download-manager').addEventListener('click', async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL('downloads.html'), active: true });
    window.close();
  });
  const pasteUrl = document.getElementById('paste-download-url');
  const pasteOpen = document.getElementById('paste-download-open');
  pasteOpen.addEventListener('click', async () => {
    const url = pasteUrl.value.trim();
    if (!/^https?:\/\//i.test(url)) {
      setStatus('Pega una URL de descarga HTTP o HTTPS válida.');
      pasteUrl.focus();
      return;
    }
    pasteOpen.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'AURORA_DL_CREATE', url });
      if (!result?.ok) throw Error(result?.error || 'No se pudo preparar la descarga');
      await chrome.tabs.create({ url: chrome.runtime.getURL('download-picker.html?id=' + encodeURIComponent(result.data.id)), active: true });
      window.close();
    } catch (error) {
      setStatus(error?.message || String(error));
      pasteOpen.disabled = false;
    }
  });
  pasteUrl.addEventListener('keydown', event => {
    if (event.key === 'Enter') pasteOpen.click();
  });

  version.textContent = `Extensión activa · v${chrome.runtime.getManifest().version}`;

  const setStatus = text => { status.textContent = String(text || ''); };

  open.addEventListener('click', async () => {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const windowId = tabs[0]?.windowId;
      if (chrome.sidePanel?.open && Number.isInteger(windowId)) {
        await chrome.sidePanel.open({ windowId });
        window.close();
        return;
      }
      await chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html') });
      window.close();
    } catch (error) {
      setStatus(error?.message || 'No se pudo abrir Aurora');
    }
  });

  vesperLink.addEventListener('click', async () => {
    try {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (active?.id && /^https?:\/\//.test(active.url || '')) {
        await chrome.storage.session.set({ vesperConnectTargetTabId: active.id });
      }
      await chrome.tabs.create({ url: chrome.runtime.getURL('vesper-pair.html'), active: true });
      window.close();
    } catch (error) { setStatus(error?.message || 'No se pudo abrir Vesper'); }
  });

  reload.addEventListener('click', async () => {
    reload.disabled = true;
    setStatus('Recargando…');
    // background captura qué superficies están abiertas ANTES del reload para
    // reabrirlas después (el propio reload dispara el pagehide del sidepanel).
    try {
      const armed = await chrome.runtime.sendMessage({ type: 'AURORA_ARM_EXPLICIT_RELOAD' });
      if (!armed?.ok) throw new Error('No se pudo guardar el estado de recarga en Aurora');
      chrome.runtime.reload();
    } catch (error) {
      setStatus(error?.message || 'No se pudo preparar la recarga');
      reload.disabled = false;
    }
  });
})();

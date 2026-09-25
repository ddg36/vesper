(() => {
  'use strict';

  const version = document.getElementById('version');
  const status = document.getElementById('status');
  const open = document.getElementById('open');
  const reload = document.getElementById('reload');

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
      setStatus(error?.message || 'No se pudo abrir Vesper');
    }
  });

  reload.addEventListener('click', async () => {
    reload.disabled = true;
    setStatus('Recargando…');
    // background captura qué superficies están abiertas ANTES del reload para
    // reabrirlas después (el propio reload dispara el pagehide del sidepanel).
    try {
      const armed = await chrome.runtime.sendMessage({ type: 'VESPER_ARM_EXPLICIT_RELOAD' });
      if (!armed?.ok) throw new Error('No se pudo guardar el estado de recarga en Vesper');
      chrome.runtime.reload();
    } catch (error) {
      setStatus(error?.message || 'No se pudo preparar la recarga');
      reload.disabled = false;
    }
  });

  // vesper pairing: a one-time code from Settings → Devices becomes this
  // extension's session token (chrome.storage.local, read by background.js).
  const VESPER = 'http://127.0.0.1:7780';
  const TOKEN_KEY = 'vesper_token';
  const pairForm = document.getElementById('pair');
  const linked = document.getElementById('linked');
  const who = document.getElementById('who');
  const MESSAGES = {
    'pairing.not_found': 'That code is not valid or has expired: make a new one.',
    'pairing.consumed': 'That code was already used: make a new one.',
  };

  const show = async () => {
    const { [TOKEN_KEY]: token } = await chrome.storage.local.get(TOKEN_KEY);
    let me = null;
    if (token) {
      try {
        const response = await fetch(`${VESPER}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
        if (response.status === 401) await chrome.storage.local.remove(TOKEN_KEY);
        else if (response.ok) me = await response.json();
        else setStatus(`vesper answered ${response.status}`);
      } catch (_) {
        setStatus('vesper is not running on 127.0.0.1:7780.');
        me = { user_name: '…' };
      }
    }
    pairForm.hidden = Boolean(me);
    linked.hidden = !me;
    if (me) who.textContent = `Connected to vesper as ${me.user_name}.`;
  };

  pairForm.addEventListener('submit', async event => {
    event.preventDefault();
    setStatus('Connecting…');
    try {
      const response = await fetch(`${VESPER}/api/pair/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: document.getElementById('code').value, label: `Browser extension · ${navigator.userAgentData?.brands?.at(-1)?.brand ?? 'Chrome'}` }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(MESSAGES[data.error] ?? data.error ?? `HTTP ${response.status}`);
      await chrome.storage.local.set({ [TOKEN_KEY]: data.token });
      setStatus('');
      await show();
    } catch (error) {
      setStatus(error?.message === 'Failed to fetch' ? 'vesper is not running on 127.0.0.1:7780.' : error?.message);
    }
  });

  document.getElementById('unlink').addEventListener('click', async () => {
    const { [TOKEN_KEY]: token } = await chrome.storage.local.get(TOKEN_KEY);
    const revoked = await fetch(`${VESPER}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).then(r => r.ok, () => false);
    await chrome.storage.local.remove(TOKEN_KEY);
    setStatus(revoked ? 'Disconnected.' : 'Disconnected here; vesper was not reachable, remove it in Settings → Devices.');
    await show();
  });

  show();
})();

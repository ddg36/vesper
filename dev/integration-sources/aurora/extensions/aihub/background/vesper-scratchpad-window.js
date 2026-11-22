// Open the real Vesper Preact Scratchpad. This uses the browser's Vesper login
// session, not the extension's device token. No notes are stored in Aurora.
async function _openVesperScratchpadWindow() {
  const base = await _vesperBaseUrl();
  const url = base + '/#scratchpad';
  const response = await fetch(base + '/', {
    method: 'HEAD', signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error('Vesper Desktop no responde (HTTP ' + response.status + ')');
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find(tab => {
    try {
      const u = new URL(tab.url || '');
      return u.origin === base && u.hash === '#scratchpad';
    } catch { return false; }
  });
  if (existing?.id && Number.isInteger(existing.windowId)) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
    return { ok: true, reused: true };
  }
  await chrome.windows.create({ url, type: 'popup', width: 1040, height: 760, focused: true });
  return { ok: true, reused: false };
}

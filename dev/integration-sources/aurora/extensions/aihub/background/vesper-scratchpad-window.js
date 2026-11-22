// Open the real Vesper Preact Scratchpad. This uses the browser's Vesper login
// session, not the extension's device token. No notes are stored in Aurora.
async function _openVesperScratchpadWindow() {
  const url = 'http://127.0.0.1:7785/#scratchpad';
  const response = await fetch('http://127.0.0.1:7785/', {
    method: 'HEAD', signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error('Vesper Desktop no responde (HTTP ' + response.status + ')');
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find(tab => {
    try {
      const u = new URL(tab.url || '');
      return u.hostname === '127.0.0.1' && u.port === '7785' && u.hash === '#scratchpad';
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

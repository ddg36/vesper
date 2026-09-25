chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'VESPER_OFFSCREEN_CLIPBOARD') return;
  (async () => {
    try {
      if (msg.action === 'write') {
        const value = String(msg.text || '');
        try {
          await navigator.clipboard.writeText(value);
        } catch (_) {
          const field = document.createElement('textarea');
          field.value = value;
          document.body.appendChild(field);
          field.select();
          if (!document.execCommand('copy')) throw new Error('Clipboard copy fue rechazado');
          field.remove();
        }
        sendResponse({ ok: true });
        return;
      }
      let text = '';
      try {
        text = await navigator.clipboard.readText();
      } catch (_) {
        const field = document.createElement('textarea');
        document.body.appendChild(field);
        field.focus();
        if (!document.execCommand('paste')) throw new Error('Clipboard paste fue rechazado');
        text = field.value;
        field.remove();
      }
      sendResponse({ ok: true, text });
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || String(error), text: '' });
    }
  })();
  return true;
});

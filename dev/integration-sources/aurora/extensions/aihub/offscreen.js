// Pide el prompt agéntico a la página puente de la UI de Aurora (iframe oculto).
function pedirPrimer(base, headers) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const frame = document.createElement('iframe');
    frame.hidden = true;
    const terminar = (error, text) => {
      clearTimeout(timer);
      removeEventListener('message', alResponder);
      frame.remove();
      if (error) reject(error); else resolve(text);
    };
    const timer = setTimeout(() => terminar(new Error('Aurora no respondió el prompt agéntico (¿backend caído?)')), 15000);
    const alResponder = event => {
      const data = event.data;
      if (event.source !== frame.contentWindow || data?.type !== 'AURORA_PRIMER_RESULT' || data.id !== id) return;
      if (data.ok && data.text) terminar(null, data.text);
      else terminar(new Error(data.error || 'prompt agéntico vacío'));
    };
    addEventListener('message', alResponder);
    frame.addEventListener('load', () => frame.contentWindow?.postMessage({ type: 'AURORA_PRIMER_REQUEST', id, headers }, base));
    frame.src = `${base}/ui/primer-bridge.html`;
    document.body.appendChild(frame);
  });
}

async function escribirClipboard(value) {
  try {
    await navigator.clipboard.writeText(value);
  } catch (_) {
    const field = document.createElement('textarea');
    field.value = value;
    document.body.appendChild(field);
    field.select();
    const copiado = document.execCommand('copy');
    field.remove();
    if (!copiado) throw new Error('Clipboard copy fue rechazado');
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'AURORA_OFFSCREEN_PRIMER') {
    (async () => {
      try {
        const text = await pedirPrimer(String(msg.base || ''), msg.headers || {});
        await escribirClipboard(text);
        sendResponse({ ok: true, chars: text.length });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }
  if (msg?.type !== 'AURORA_OFFSCREEN_CLIPBOARD') return;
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

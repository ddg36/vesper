// Puente para la extensión: genera el MISMO prompt agéntico que copia el botón
// {} del footer (getCloudToolPrimer) sin abrir el sidepanel. La extensión carga
// esta página en un iframe oculto (offscreen.html) y le pide el texto por
// postMessage; los headers de auth los trae ella, esta página no tiene sesión.
import { getCloudToolPrimer } from './components/shared/cloud-tool-primer.js';

addEventListener('message', async event => {
  const msg = event.data;
  if (msg?.type !== 'AURORA_PRIMER_REQUEST' || !String(event.origin).startsWith('chrome-extension://')) return;
  const reply = payload => event.source.postMessage({ type: 'AURORA_PRIMER_RESULT', id: msg.id, ...payload }, event.origin);
  try {
    globalThis.__AURORA_HDRS__ = () => msg.headers || { 'Content-Type': 'application/json' };
    reply({ ok: true, text: await getCloudToolPrimer({ refresh: true }) });
  } catch (error) {
    reply({ ok: false, error: String(error?.message || error) });
  }
});

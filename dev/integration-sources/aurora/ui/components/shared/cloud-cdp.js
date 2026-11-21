// Transporte CDP para las sesiones Cloud desde la UI.
//
// El camino viejo (postMessage al relay dentro del iframe) sólo entrega cuando
// el pane está vivo y a la vista: con el panel en Oculto el proveedor contesta
// pero Aurora nunca se entera y se queda "Pensando" para siempre. CDP inyecta
// en el iframe sin depender del foco ni de que esté visible, que es justamente
// para lo que se migraron los relays.
//
// Espeja el ciclo ya probado de src/tools/cloud_ask.py (_cdp_cloud_ask):
// estado -> baseline -> text -> submit -> esperar a que arranque -> esperar fin.

import { bgRequest } from './ext-bridge.js';

const FRAGMENTOS = {
  claude: 'claude.ai',
  gemini: 'gemini.google.com',
  chatgpt: 'chatgpt.com',
  openai: 'chatgpt.com',
  deepseek: 'chat.deepseek.com',
  grok: 'grok.com',
  kimi: 'kimi.com',
  meta: 'meta.ai',
  qwen: 'chat.qwen.ai',
  perplexity: 'perplexity.ai',
  poe: 'poe.com',
};

export function fragmentoDe(aiId) {
  return FRAGMENTOS[String(aiId || '').toLowerCase()] || null;
}

export function providerIdFromUrl(value = '') {
  let host = '';
  try { host = new URL(String(value || '')).hostname.toLowerCase(); } catch (_) { return null; }
  if (host === 'chatgpt.com' || host.endsWith('.chatgpt.com')) return 'chatgpt';
  if (host === 'claude.ai' || host.endsWith('.claude.ai')) return 'claude';
  if (host === 'gemini.google.com') return 'gemini';
  if (host === 'chat.deepseek.com') return 'deepseek';
  if (host === 'grok.com' || host.endsWith('.grok.com')) return 'grok';
  if (host === 'kimi.com' || host.endsWith('.kimi.com')
    || host === 'kimi.ai' || host.endsWith('.kimi.ai')
    || host === 'kimi.moonshot.cn') return 'kimi';
  if (host === 'meta.ai' || host.endsWith('.meta.ai')) return 'meta';
  if (host === 'chat.qwen.ai') return 'qwen';
  if (host === 'perplexity.ai' || host.endsWith('.perplexity.ai')) return 'perplexity';
  if (host === 'poe.com' || host.endsWith('.poe.com')) return 'poe';
  return null;
}

export async function cdpOp(urlFragment, op, payload, timeoutMs = 15000, targetUrl = '', paneId = '', tabId = null, surfaceInstanceId = '') {
  try {
    const r = await bgRequest({
      type: 'AURORA_CDP_DELIVER', urlFragment, op, payload, targetUrl, paneId, tabId, surfaceInstanceId,
    }, timeoutMs);
    return r || { ok: false, error: 'sin respuesta' };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

export async function cdpDisponible(aiId) {
  const frag = fragmentoDe(aiId);
  if (!frag) return false;
  const estado = await cdpOp(frag, 'estado', undefined, 6000);
  return !!(estado?.ok && estado.composer);
}

// Cromo de la interfaz que aparece en el texto crudo y NO es respuesta. Sin
// esto, el respaldo capturaba cosas como "How would you rate this GPT so far?"
// (el banner de calificación de ChatGPT) y las guardaba como si el modelo
// hubiera contestado eso. Medido en vivo contra los tres proveedores.
const LINEAS_CROMO = [
  // ChatGPT
  /^how would you rate this/i,
  /^new version of .*available/i,
  /^continue chatting to use/i,
  /^today\b.*\d{1,2}:\d{2}/i,
  /^ayer\b|^hoy\b.*\d{1,2}:\d{2}/i,
  // Gemini
  /^conversaci[oó]n con gemini$/i,
  /^(t[uú] dijiste|you said)$/i,
  /^gemini dijo$/i,
  /^gemini$/i,
  /^flash$/i,
  // El descargo del pie: se colaba como "respuesta" cuando el modelo aún no
  // había escrito nada.
  /es una ia y puede cometer errores/i,
  /can make mistakes\.?\s*(check|consider)/i,
  /puede cometer errores\.?\s*(considera|comprueba)/i,
  // DeepSeek
  /^ai-generated, for reference only$/i,
  /^(deepthink|expert|detect root)$/i,
  // Botonera común de Aurora y de los proveedores
  /^(copiar|copy|a notas|regenerar|regenerate|leer|share|compartir)$/i,
  /^(good response|bad response|me gusta|no me gusta)$/i,
];

/** Saca del texto crudo las líneas que son interfaz, no respuesta. */
export function limpiarCrudo(texto = '') {
  return String(texto)
    .split('\n')
    .filter(linea => {
      const l = linea.trim();
      if (!l) return false;
      return !LINEAS_CROMO.some(patron => patron.test(l));
    })
    .join('\n')
    .trim();
}

/**
 * Lo que se agregó a `ahora` respecto de `antes`.
 *
 * La conversación crece por el final, así que se descarta el prefijo común y
 * queda la cola nueva. Es el respaldo cuando el adaptador del proveedor no
 * sirve (clases renombradas, turno viejo): no depende de ningún selector.
 */
export function textoAgregado(antes = '', ahora = '') {
  // Se compara SIEMPRE sobre texto ya limpio: si el cromo entra en el diff,
  // termina guardado como si fuera la respuesta del modelo.
  const a = limpiarCrudo(antes);
  const b = limpiarCrudo(ahora);
  if (!b) return '';
  if (!a) return b.trim();
  if (b === a) return '';
  let i = 0;
  const tope = Math.min(a.length, b.length);
  while (i < tope && a[i] === b[i]) i += 1;
  const cola = b.slice(i).trim();
  // Si el prefijo común es ínfimo, la página se re-renderizó entera y el diff
  // no significa nada: no inventar una respuesta con eso.
  if (i < Math.min(40, Math.floor(a.length * 0.3))) return '';
  return cola;
}

/** Estado semántico puntual de la sesión, leído por CDP. */
export async function estadoCloudCdp(aiId, {
  targetUrl = '', paneId = '', tabId = null, timeoutMs = 8000,
} = {}) {
  const frag = fragmentoDe(aiId);
  if (!frag) return { ok: false, url: targetUrl, reason: 'cdp_sin_fragmento' };
  const result = await cdpOp(frag, 'conversation', undefined, timeoutMs, targetUrl, paneId, tabId);
  if (!result?.ok) return {
    ok: false, url: targetUrl, reason: 'cdp_session_state_fallo',
    error: result?.error || 'No se pudo leer la sesión por CDP.',
  };
  return {
    ok: true,
    url: String(result.url || targetUrl || ''),
    provider: result.provider || aiId,
    generating: !!result.generating,
    composer: !!result.composer,
    // No se necesita heurística DOM de thread: null significa "desconocido"
    // y el caller conserva la URL si el proveedor todavía no navegó.
    isThread: null,
  };
}

export async function conversationCloudCdp(aiId, {
  targetUrl = '', paneId = '', tabId = null, timeoutMs = 10000,
} = {}) {
  const frag = fragmentoDe(aiId);
  if (!frag) return { ok: false, reason: 'cdp_sin_fragmento' };
  return cdpOp(frag, 'conversation', undefined, timeoutMs, targetUrl, paneId, tabId);
}

/**
 * Manda `prompt` al proveedor y espera su respuesta, todo por CDP.
 * Devuelve {ok, text, reason}. No depende de que el pane esté visible.
 */
export async function askCloudCdp(aiId, prompt, {
  signal, timeoutMs = 180000, onChunk, arranqueMs = 45000, soloLeer = false,
  targetUrl = '', paneId = '', tabId = null, images = [], files = [], requestId: requestedId = '',
  internal = false,
} = {}) {
  // Reloj propio del transporte. Antes se usaba más abajo sin declararlo:
  // una respuesta instantánea podía salir antes de tocar esas ramas, pero si
  // demoraba una lectura más lanzaba ReferenceError y Cloud caía al relay DOM
  // (que no puede enviar con el iframe oculto). De ahí el fallo aparentemente
  // aleatorio después de varios mensajes sanos.
  const frag = fragmentoDe(aiId);
  if (!frag) return { ok: false, text: '', reason: 'cdp_sin_fragmento' };
  const dataUrlDeBlob = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('No se pudo leer el adjunto.'));
    reader.readAsDataURL(blob);
  });
  const serializarAdjuntos = async () => {
    const serialImages = [];
    for (const image of Array.isArray(images) ? images : []) {
      if (typeof image === 'string') serialImages.push(image);
      else if (typeof Blob !== 'undefined' && image instanceof Blob) serialImages.push(await dataUrlDeBlob(image));
      else if (typeof image?.dataUrl === 'string') serialImages.push(image.dataUrl);
    }
    const serialFiles = [];
    for (let index = 0; index < (Array.isArray(files) ? files.length : 0); index += 1) {
      const file = files[index];
      if (!file) continue;
      if (typeof Blob !== 'undefined' && file instanceof Blob) serialFiles.push({ name: file.name || `file-${index}`, type: file.type || 'application/octet-stream', content: await dataUrlDeBlob(file) });
      else if (typeof file === 'string') serialFiles.push({ name: `file-${index}.txt`, type: 'text/plain', content: file });
      else serialFiles.push({ name: file.name || `file-${index}`, type: file.type || 'application/octet-stream', content: typeof file.content === 'string' ? file.content : '' });
    }
    return { images: serialImages, files: serialFiles };
  };

  const requestId = String(requestedId || '')
    || globalThis.crypto?.randomUUID?.()
    || `cloud-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let attachments = { images: [], files: [] };
  if (!soloLeer) {
    try { attachments = await serializarAdjuntos(); }
    catch (error) { return { ok: false, text: '', reason: 'cdp_attach_serializacion_fallo', error: error?.message || String(error) }; }
  }
  const progress = event => {
    const d = event?.detail || {};
    if (String(d.requestId || '') !== requestId) return;
    if (typeof onChunk === 'function' && typeof d.text === 'string' && ['chunk', 'generating', 'completed'].includes(String(d.phase || ''))) {
      try { onChunk(d.text); } catch (_) {}
    }
  };
  window.addEventListener('aurora:cloud-cdp-progress', progress);
  const cancel = () => bgRequest({ type: 'AURORA_CLOUD_ASK_CDP_CANCEL', requestId, reason: 'ui_abort' }, 4000).catch(() => {});
  signal?.addEventListener?.('abort', cancel, { once: true });
  try {
    const result = await bgRequest({
      type: 'AURORA_CLOUD_ASK_CDP', requestId, urlFragment: frag, targetUrl, paneId, tabId,
      prompt: String(prompt || ''), soloLeer, internal: internal === true, timeoutMs, arranqueMs, attachments,
    }, Math.max(15000, Number(timeoutMs) + 12000));
    void bgRequest({ type: 'AURORA_CLOUD_ASK_CDP_ACK', requestId }, 4000).catch(() => {});
    return result;
  } catch (error) {
    return { ok: false, text: '', reason: signal?.aborted ? 'abortado' : 'cdp_supervisor_fallo', error: error?.message || String(error), requestId };
  } finally {
    window.removeEventListener('aurora:cloud-cdp-progress', progress);
    signal?.removeEventListener?.('abort', cancel);
  }
}

export async function stopCloudCdp(aiId, targetUrl = '', paneId = '', tabId = null) {
  const frag = fragmentoDe(aiId);
  if (!frag) return { ok: false, reason: 'cdp_sin_fragmento' };
  return cdpOp(frag, 'stop', undefined, 8000, targetUrl, paneId, tabId);
}

// Reprocesar es una acción de background (busca+valida+ejecuta+entrega la
// última tool real), no un op de CDP suelto como los de arriba -- por eso va
// directo por bgRequest en vez de cdpOp. Antes sólo se podía disparar desde
// el widget flotante DENTRO de la tab/pane; esto deja que Aurora Chat mande
// la misma orden en remoto (paneId/tabId identifican el destino, igual que
// el resto de las acciones Cloud CDP de este archivo).
export async function reprocesarUltimaToolCloud(aiId, targetUrl = '', paneId = '', tabId = null) {
  const frag = fragmentoDe(aiId);
  if (!frag) return { ok: false, error: 'Proveedor no reconocido.' };
  let conversacion = '';
  try { conversacion = new URL(targetUrl).pathname; } catch (_) {}
  try {
    const result = await bgRequest({
      type: 'VIGILIA_REPROCESAR_CDP',
      userInitiated: true,
      origen: {
        sitio: frag, driver: aiId, href: targetUrl,
        surface: tabId != null ? 'tab' : 'assistant-cloud',
        paneId: String(paneId || ''), tabId: tabId != null ? Number(tabId) : null,
        conversacion,
      },
    }, 180000);
    return result || { ok: false, error: 'Sin respuesta del background' };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

export async function regenerateCloudCdp(aiId, targetUrl = '', paneId = '', tabId = null, turnId = '') {
  const frag = fragmentoDe(aiId);
  if (!frag) return { ok: false, reason: 'cdp_sin_fragmento' };
  return cdpOp(frag, 'regenerate', { turnId: String(turnId || '') }, 12000, targetUrl, paneId, tabId);
}

export async function editTurnCloudCdp(aiId, { original = '', texto = '', turnId = '' } = {}, targetUrl = '', paneId = '', tabId = null) {

  const frag = fragmentoDe(aiId);
  const nuevo = String(texto || '').trim();
  if (!frag) return { ok: false, reason: 'cdp_sin_fragmento' };
  if (!nuevo) return { ok: false, error: 'Escribe el texto nuevo primero.' };
  return cdpOp(frag, 'edit_turn', { original, texto: nuevo, turnId: String(turnId || '') }, 25000, targetUrl, paneId, tabId);
}

export async function answerNowCloudCdp(aiId, targetUrl = '', paneId = '', tabId = null) {
  const frag = fragmentoDe(aiId);
  if (!frag) return { ok: false, reason: 'cdp_sin_fragmento' };
  return cdpOp(frag, 'answer_now', undefined, 12000, targetUrl, paneId, tabId);
}

export async function newConversationCloudCdp(aiId, targetUrl = '', paneId = '', tabId = null) {
  const frag = fragmentoDe(aiId);
  if (!frag) return { ok: false, reason: 'cdp_sin_fragmento' };
  return cdpOp(frag, 'new_conversation', undefined, 15000, targetUrl, paneId, tabId);
}

export async function compactionReadyCloudCdp(aiId, targetUrl = '', paneId = '', tabId = null) {
  return bgRequest({
    type: 'AURORA_COMPACTION_READY_CDP',
    origen: vigiliaOrigin(aiId, targetUrl, paneId, tabId),
  }, 10000);
}

function vigiliaOrigin(aiId, targetUrl = '', paneId = '', tabId = null) {
  return {
    paneId: String(paneId || ''), href: String(targetUrl || ''),
    sitio: fragmentoDe(aiId) || '', provider: String(aiId || ''),
    tabId: Number.isInteger(tabId) ? tabId : null,
    topLevel: Number.isInteger(tabId), surface: Number.isInteger(tabId) ? 'tab' : 'assistant-cloud',
  };
}

// Lectura pura: NO arranca watcher (a diferencia de action:'status'). Para el
// indicador de "autocontinuar activo" en el chat de Aurora.
export async function autoContinuePeekCdp(aiId, targetUrl = '', paneId = '', tabId = null) {
  return bgRequest({ type: 'VIGILIA_AUTO_CONTINUE_CDP', action: 'peek',
    origen: vigiliaOrigin(aiId, targetUrl, paneId, tabId) }, 8000);
}

export async function autoContinueToggleCdp(aiId, enabled, targetUrl = '', paneId = '', tabId = null, bleedKey = '') {
  return bgRequest({ type: 'VIGILIA_AUTO_CONTINUE_CDP', action: 'toggle', enabled: enabled === true,
    bleedKey: String(bleedKey || ''),
    origen: vigiliaOrigin(aiId, targetUrl, paneId, tabId) }, 12000);
}

export async function setCloudSteeringCdp(aiId, text, targetUrl = '', paneId = '', tabId = null) {
  const limpio = String(text || '').trim();
  if (!limpio) return { ok: false, error: 'Escribe una indicación primero.', paneId };
  if (limpio.length > 12000) return { ok: false, error: 'La indicación supera 12.000 caracteres.', paneId };
  return bgRequest({ type: 'VIGILIA_STEERING_SET_CDP', action: 'attach', text: limpio,
    origen: vigiliaOrigin(aiId, targetUrl, paneId, tabId) }, 8000);
}

export async function cancelCloudSteeringCdp(aiId, targetUrl = '', paneId = '', tabId = null) {
  return bgRequest({ type: 'VIGILIA_STEERING_CANCEL_CDP',
    origen: vigiliaOrigin(aiId, targetUrl, paneId, tabId) }, 8000);
}

export default askCloudCdp;

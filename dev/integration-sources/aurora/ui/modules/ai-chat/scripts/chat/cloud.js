
import { historial, cargando, cloudGenerando, agregarMensajeRico } from './mensajes.js';
import { askCloudCdp, stopCloudCdp, estadoCloudCdp, conversationCloudCdp, newConversationCloudCdp, compactionReadyCloudCdp } from '../../../../components/shared/cloud-cdp.js?v=v2-cloud-sync';
import { postJSON, getJSON, putJSON } from '../../../../components/shared/api.js';
import { detectarToolResultado, posicionToolDraft, toolVisual, emitirToolVisual, separarToolDraft } from '../../../../components/shared/cloud-tool-visual.js';
import { detectProviderConstraint } from '../../../../components/shared/provider-capacity.js?v=v2-security-challenge';

// Gemini puede tardar más de 45 s en arrancar o cerrar una respuesta,
// especialmente después de varias tools seguidas. El timeout exterior debe ser
// igual o mayor que el del supervisor CDP; si no, la UI aborta una solicitud
// todavía viva y fabrica `cloud_iteration_timeout` aunque el proveedor siga
// trabajando. 120 s queda alineado con una ejecución lenta y sigue siendo un
// límite finito por iteración.
const CLOUD_ITERATION_TIMEOUT_MS = 120000;
const COMPACTION_MAX_CHARS = 48_000;
const COMPACTION_MAX_TOOL_CALLS = 8;

function conTiempoMaximo(promise, ms = CLOUD_ITERATION_TIMEOUT_MS, reason = 'cloud_iteration_timeout', onTimeout) {
  let timer;
  const limite = new Promise(resolve => {
    timer = setTimeout(() => {
      try { onTimeout?.(); } catch (_) {}
      resolve({
        ok: false,
        text: '',
        reason,
        diagnostic: 'La sesión Cloud superó el tiempo máximo sin cerrar su respuesta.',
      });
    }, ms);
  });
  return Promise.race([promise, limite]).finally(() => clearTimeout(timer));
}

function emitirEstadoSesion(type, detail) {
  window.dispatchEvent(new CustomEvent(type, { detail: { ts: Date.now(), ...detail } }));
}

const _cloudRunsActivas = new Map();
// paneId -> timestamp del último envío por composer que terminó. Mientras esté
// fresco, el poll de espejo NO inyecta turnos de ese pane: enviarACloud ya
// agregó el turno del usuario y la respuesta, y el poll los duplicaba porque
// su lectura del DOM y el mensaje de Aurora difieren lo justo para saltar el
// dedup por texto.
const _cloudRunReciente = new Map();
const RUN_RECIENTE_MS = 20000;

export function cloudRunReciente(paneId = 'cloud') {
  const t = _cloudRunReciente.get(paneId) || 0;
  return Date.now() - t < RUN_RECIENTE_MS;
}

export function cloudPaneGenerando(paneId = 'cloud') {
  return _cloudRunsActivas.has(paneId);
}

export function cancelarEjecucionCloud(reason = 'user', paneId = 'cloud') {
  const run = _cloudRunsActivas.get(paneId);
  if (!run || run.controller.signal.aborted) return false;
  run.controller.abort(reason);
  // Liberar el candado de UI inmediatamente. El finally de la corrida puede
  // tardar mientras un CDP/relay pendiente resuelve, pero el composer no debe
  // quedar bloqueado esperando esa promesa.
  _cloudRunsActivas.delete(paneId);
  emitirEstadoSesion('aurora:cloud-session-run', { paneId, status: 'idle', reason });
  return true;
}

// El contexto de Duo describe un layout, no una instrucción por turno. Se
// recuerda por conversación y por panel compañero: si el usuario cambia el
// módulo de al lado se presenta el nuevo contrato una vez; si no, no se
// infla el contexto de cada mensaje Cloud.

function esAckInternoAurora(texto = '') {
  const lineas = String(texto || '').replace(/\r\n?/g, '\n')
    .split('\n').map(linea => linea.trim()).filter(Boolean);
  if (!lineas.length) return false;
  const ultima = lineas.at(-1).replace(/^[-*#>\s]+/, '').replace(/[.!…]+$/, '').trim();
  if (!/^waiting$/i.test(ultima)) return false;
  return lineas.slice(0, -1).every(linea => /^(?:#+\s*)?(?:gemini|chatgpt|deepseek|qwen|claude|perplexity|grok|kimi|poe)(?:\s+(?:dijo|said))?[:：]?$/i.test(linea));
}

function actualizarMensaje(uiId, patch) {
  if (!uiId) return false;
  const arr = historial.value;
  const i = arr.findIndex(m => m._uiId === uiId);
  if (i < 0) return false;
  historial.value = [...arr.slice(0, i), { ...arr[i], ...patch, _uiId: uiId }, ...arr.slice(i + 1)];
  return true;
}
function agregar(msg) { return agregarMensajeRico(msg); }

// El tool_call se pintó como tarjeta (amarillo, "Argumentos listos") mientras
// Vigilia ejecutaba en el iframe. Cuando llega el resultado, cerrar ESA tarjeta
// en vez de apilar otra suelta. Devuelve true si encontró una para cerrar.
function cerrarTarjetaToolPendiente(paneId, resultado, convId) {
  const arr = historial.value;
  for (let i = arr.length - 1; i >= 0; i--) {
    const m = arr[i];
    if (String(m?._paneId || '') !== String(paneId)) continue;
    if (m.role !== 'assistant' || !(m._toolDraft || m._toolVisual)) continue;
    const previo = m._toolVisual || m._toolDraft || {};
    if (previo.status === 'success' || previo.status === 'error') return true;
    const tool = previo.tool && previo.tool !== 'tool' ? previo.tool : resultado.tool;
    historial.value = [
      ...arr.slice(0, i),
      { ...m, _convId: m._convId ?? convId, _toolVisual: {
        ...previo, tool, paneId,
        status: resultado.status, output: resultado.output, summary: resultado.summary || previo.summary || '',
      } },
      ...arr.slice(i + 1),
    ];
    return true;
  }
  return false;
}

const _relayToolVisualPendiente = new Map();

function throttleContenido(uiId, paneId = 'cloud') {
  const INTERVALO = 120;
  let pendiente = null, timer = null, ultimo = 0;
  let destinoId = uiId;
  let turnoActual = null;
  let destinoEsTool = false;
  const nuevoDestino = () => {
    const mensaje = agregar({ role: 'assistant', content: '', _via: 'direct-ai', _paneId: paneId });
    destinoId = mensaje?._uiId || destinoId;
    destinoEsTool = false;
  };
  const aplicar = () => {
    if (pendiente != null) {
      const { text, turnId } = pendiente;
      if (!esAckInternoAurora(text)) {
        const { draft, texto } = separarToolDraft(text);
        const cambioDeTurno = Boolean(turnId && turnoActual && turnId !== turnoActual);
        if ((cambioDeTurno && destinoEsTool) || (!turnId && destinoEsTool && !draft)) nuevoDestino();
        const progresoTemprano = draft ? _relayToolVisualPendiente.get(paneId) : null;
        if (progresoTemprano) _relayToolVisualPendiente.delete(paneId);
        actualizarMensaje(destinoId, {
          content: text,
          _toolDraft: draft || undefined,
          _toolText: texto || undefined,
          ...(draft
            ? (progresoTemprano ? { _toolVisual: { ...draft, ...progresoTemprano, paneId } } : {})
            : { _toolVisual: undefined }),
          _working: false,
          _providerTurnId: turnId || turnoActual || undefined,
          _paneId: paneId,
        });
        destinoEsTool = Boolean(draft);
        if (turnId) turnoActual = turnId;
        if (draft) emitirToolVisual({ ...draft, paneId, transient: true });
      }
    }
    pendiente = null; ultimo = Date.now(); timer = null;
  };
  return {
    push(t, meta = {}) {
      pendiente = { text: t, turnId: meta.turnId || null };
      const d = Date.now() - ultimo;
      if (d >= INTERVALO) aplicar();
      else if (!timer) timer = setTimeout(aplicar, INTERVALO - d);
    },
    flush() {
      if (timer) { clearTimeout(timer); timer = null; }
      aplicar();
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      pendiente = null;
    },
    currentUiId: () => destinoId,
  };
}

// Como el reducer de Pi RPC, los eventos de ejecución actualizan una tarjeta
// por identidad. No crean mensajes user ni reemplazan la respuesta posterior.
window.addEventListener('aurora:tool-visual', event => {
  const visual = event.detail || {};
  if (!String(visual.correlationId || '').startsWith('relay-progress:')) return;
  const paneId = visual.paneId || visual.origin?.paneId;
  if (!paneId) return;
  const arr = historial.value;
  let index = -1;
  for (let i = arr.length - 1; i >= 0; i--) {
    const msg = arr[i];
    if (msg.role === 'assistant' && msg._paneId === paneId && (msg._toolDraft || msg._toolVisual)) {
      index = i;
      break;
    }
  }
  if (index < 0) {
    _relayToolVisualPendiente.set(paneId, visual);
    return;
  }
  const previo = arr[index]._toolVisual || arr[index]._toolDraft || {};
  historial.value = [
    ...arr.slice(0, index),
    { ...arr[index], _toolVisual: {
      ...previo, ...visual, paneId,
      output: visual.output || previo.output || '',
    } },
    ...arr.slice(index + 1),
  ];
});

async function asegurarConversacion(aiId, url, titulo = '') {
  try {
    const body = { llm: aiId, url };
    if (String(titulo || '').trim()) body.titulo = String(titulo).trim().slice(0, 120);
    const r = await postJSON('/db/llm/cloud/conversaciones', body);
    return r?.id ?? null;
  } catch { return null; }
}
async function persistir(convId, rol, contenido, meta = {}) {
  if (!convId) return false;
  try {
    await postJSON('/db/llm/cloud/mensajes', {
      conv_id: convId, rol, contenido,
      provider_turn_id: meta.providerTurnId || null,
      kind: meta.kind || 'dialogue',
      dialogue_content: meta.dialogueContent || null,
      source: meta.source || (rol === 'user' ? 'user' : 'provider'),
    });
    return true;
  } catch (_) {
    return false;
  }
}

const _colasSyncHilo = new Map();
window.addEventListener('aurora:cloud-sync-hilo', e => {
  const { url, aiId, turnos, paneId = 'cloud' } = e.detail || {};
  if (!Array.isArray(turnos) || !turnos.length || !url) return;
  const key = `${paneId}:${url}`;
  const previa = _colasSyncHilo.get(key) || Promise.resolve();
  const tarea = previa.then(() => sincronizarHiloConDB(aiId, url, turnos, paneId)).catch(() => {});
  _colasSyncHilo.set(key, tarea);
});

async function sincronizarHiloConDB(aiId, url, turnos, paneId = 'cloud') {
  // Si acaba de terminar un envío por composer en este pane, enviarACloud ya
  // puso el turno del usuario y la respuesta en el transcript. El poll sólo
  // persiste en DB; inyectar acá duplicaría.
  const soloPersistir = cloudRunReciente(paneId);
  const titulo = turnos.find(turn => turn.rol === 'user'
    && !detectarToolResultado(String(turn.texto || ''))
    && !esMensajeInternoCloud(String(turn.texto || '')))?.texto;
  const convId = await asegurarConversacion(aiId, url, titulo || aiId);
  if (!convId) return;
  let existentes;
  try { existentes = await getJSON(`/db/llm/cloud/conversaciones/by-url?url=${encodeURIComponent(url)}`); }
  catch (_) { existentes = null; }
  // Normalizar para el dedup: el DOM del proveedor y el mensaje que Aurora
  // agregó desde el composer difieren en espacios/saltos, y sin normalizar el
  // poll re-inyectaba el mismo turno -> mensaje duplicado en el transcript.
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
  const guardadosPorClave = new Map((existentes?.mensajes || []).map(m => [`${m.rol} ${norm(m.contenido)}`, m]));
  // Dedup primario por id de turno del proveedor: es estable y único. El texto
  // del primer agéntico trae partes volátiles (contadores de tokens, lista de
  // tabs); dedupear sólo por contenido re-persistía el mismo turno en cada poll.
  const guardadosPorTid = new Map();
  for (const m of (existentes?.mensajes || [])) {
    if (m.provider_turn_id) guardadosPorTid.set(String(m.provider_turn_id), m);
  }
  const yaEnPantalla = new Set(historial.value
    .filter(m => !m?._internal)
    .map(m => `${m.role} ${norm(m.content)}`));
  for (const { rol, texto, turnId } of turnos) {
    const clave = `${rol} ${norm(texto)}`;
    const clasificacion = clasificarTurnoCloud({ rol, texto });
    if (turnId) clasificacion.providerTurnId = String(turnId);
    const existente = (turnId && guardadosPorTid.get(String(turnId))) || guardadosPorClave.get(clave);
    if (existente) {
      if (String(existente.kind || 'dialogue') !== clasificacion.kind
          || String(existente.dialogue_content || '') !== clasificacion.dialogueContent
          || String(existente.source || '') !== clasificacion.source
          || (turnId && String(existente.provider_turn_id || '') !== String(turnId))) {
        await putJSON(`/db/llm/cloud/mensajes/${existente.id}`, {
          contenido: texto,
          kind: clasificacion.kind,
          dialogue_content: clasificacion.dialogueContent || null,
          source: clasificacion.source,
          provider_turn_id: turnId ? String(turnId) : null,
        }).catch(() => null);
      }
      continue;
    }
    await persistir(convId, rol, texto, clasificacion);
    const guardado = { rol, contenido: texto, provider_turn_id: turnId ? String(turnId) : null, ...clasificacion };
    guardadosPorClave.set(clave, guardado);
    if (turnId) guardadosPorTid.set(String(turnId), guardado);
    // Turno que Vigilia escribió con el resultado de una tool: no es del
    // usuario aunque viaje con su rol. Cierra la tarjeta del tool_call que
    // quedó pendiente (amarillo) en vez de apilar otra. Exento de soloPersistir:
    // enviarACloud NO pinta el resultado, sólo la respuesta final.
    const resultado = rol === 'user' ? detectarToolResultado(texto) : null;
    if (resultado && !yaEnPantalla.has(clave)) {
      // Cierra la tarjeta viva del stream si existe. Si no (recarga: sólo hay
      // hidratación de DB), NO se apila una suelta — la hidratación de
      // _visiblesTodos ya reconstruye la tarjeta tool_call con su resultado.
      cerrarTarjetaToolPendiente(paneId, resultado, convId);
      continue;
    }
    if (yaEnPantalla.has(clave) || soloPersistir) continue;
    const { draft, texto: textoLimpio } = rol === 'assistant' ? separarToolDraft(texto) : { draft: null, texto: '' };
    agregar({
      role: rol, content: textoLimpio || texto, _via: 'direct-ai', _espontaneo: true, _convId: convId,
      _paneId: paneId, _toolDraft: draft || undefined,
    });
  }
  window.dispatchEvent(new CustomEvent('aurora:cloud-history-changed', {
    detail: { aiId, url, convId, paneId },
  }));
  return { ok: true, convId, total: turnos.length, stored: guardadosPorClave.size };
}

function clasificarTurnoCloud({ rol, texto } = {}) {
  const role = String(rol || '');
  const content = String(texto || '').trim();
  if (role === 'user') {
    if (detectarToolResultado(content)) return { kind: 'tool_result', dialogueContent: '', source: 'aurora' };
    if (esMensajeInternoCloud(content)) return { kind: 'internal', dialogueContent: '', source: 'aurora' };
    return { kind: 'dialogue', dialogueContent: content, source: 'user' };
  }
  if (role === 'assistant') {
    const separated = separarToolDraft(content);
    if (separated.draft || toolCallsDeMensaje({ role, content }).length) {
      return { kind: 'tool_call', dialogueContent: String(separated.texto || '').trim(), source: 'provider' };
    }
    return { kind: 'dialogue', dialogueContent: content, source: 'provider' };
  }
  return { kind: 'internal', dialogueContent: '', source: 'aurora' };
}

const PROVEEDOR_TITULO = 'chatgpt|openai|gemini|google gemini|claude|claude\\.ai|grok|copilot|microsoft copilot|deepseek|qwen|perplexity|kimi|kimi\\.ai|meta ai|meta\\.ai|mistral|le chat|poe|you\\.com';

export function tituloConversacionCloud(raw) {
  let t = String(raw || '').trim();
  if (!t) return '';
  t = t.replace(new RegExp(`\\s*[-|·/\\\\]\\s*(${PROVEEDOR_TITULO})\\s*$`, 'i'), '');
  t = t.replace(new RegExp(`^\\s*(${PROVEEDOR_TITULO})\\s*[-|·/\\\\]\\s*`, 'i'), '').trim();
  if (new RegExp(`^(${PROVEEDOR_TITULO}|new chat|nueva conversación|nuevo chat|untitled|sin título)$`, 'i').test(t)) return '';
  return t.slice(0, 80);
}

export async function sincronizarConversacionCloud({ aiId, url, paneId = 'cloud', tabId = null } = {}) {
  const snapshot = await conversationCloudCdp(aiId, {
    targetUrl: url, paneId, tabId, timeoutMs: 12000,
  });
  if (!snapshot?.ok) return { ok: false, reason: snapshot?.reason || 'snapshot_failed', error: snapshot?.error || 'No se pudo leer la conversación por CDP.' };
  if (snapshot.generating) return { ok: false, reason: 'provider_busy', error: 'La AI todavía está escribiendo; sincroniza cuando termine.' };
  const syncedUrl = String(snapshot.url || url || '');
  const titulo = tituloConversacionCloud(snapshot.title);
  // El proveedor navegó a una conversación NUEVA/vacía (botón "New chat", o el
  // sidebar). El pane ya no es el hilo que Aurora tenía: hay que soltar ese
  // hilo, no ignorar el cambio. `home:true` se lo dice al caller para que
  // limpie transcript + URL + convId.
  const esHome = !/\/(c|app|chat|a|g|share|s)\/[^/]/.test(syncedUrl);
  const cambioDeUrl = syncedUrl && String(url || '') && syncedUrl.split('#')[0] !== String(url).split('#')[0];
  const turnos = (Array.isArray(snapshot.messages) ? snapshot.messages : [])
    .filter(message => ['user', 'assistant'].includes(message.role) && String(message.content || '').trim())
    .map(message => ({
      rol: message.role,
      texto: String(message.content).trim(),
      turnId: String(message.turnId || message.id || ''),
    }));
  if (!turnos.length) {
    if (esHome && cambioDeUrl) return { ok: true, url: syncedUrl, turns: 0, home: true, kinds: {}, title: titulo };
    return { ok: false, reason: 'empty_conversation', error: 'El proveedor todavía no tiene turnos para sincronizar.' };
  }
  const result = await sincronizarHiloConDB(aiId, syncedUrl, turnos, paneId);
  const kinds = turnos.reduce((counts, turn) => {
    const kind = clasificarTurnoCloud(turn).kind;
    counts[kind] = Number(counts[kind] || 0) + 1;
    return counts;
  }, {});
  return { ...result, url: syncedUrl, turns: turnos.length, kinds, title: titulo };
}

function argsCompactos(args) {
  const o = {};
  for (const [k, v] of Object.entries(args || {})) {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    o[k] = s.length > 100 ? s.slice(0, 100) + `…(${s.length})` : s;
  }
  return JSON.stringify(o);
}

function nuevoTurnId() {
  try { return `cloud-turn-${crypto.randomUUID()}`; }
  catch { return `cloud-turn-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

// El backend guarda updated_at como número (segundos o ms según la fila) o
// como texto de fecha. Se normaliza a ms para poder medir antigüedad.

// Un turno interrumpido deja de ser recuperable pasado un rato: reenviarlo
// horas después no retoma nada útil y, si el proveedor quedó en un muro o
// colgado, arranca una corrida que nunca termina y traba el composer para
// TODAS las pestañas (cargando/cloudGenerando quedan prendidas). Medido en
// vivo: turnos viejos de pruebas revivían en cada reload y bloqueaban Aurora.
const MAX_EDAD_TURNO_MS = 10 * 60 * 1000;

function toolCallsDeMensaje(message = {}) {
  const calls = [];
  const seen = new Set();
  const push = (tool, args = {}) => {
    const cleanTool = String(tool || '').trim();
    if (!cleanTool) return;
    const cleanArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const key = `${cleanTool}\0${JSON.stringify(cleanArgs)}`;
    if (seen.has(key)) return;
    seen.add(key);
    calls.push({ tool: cleanTool, args: cleanArgs });
  };
  const visual = message._toolVisual;
  if (visual?.tool && visual.tool !== 'tool inválida') push(visual.tool, visual.args || {});
  const draft = message._toolDraft;
  if (draft?.tool && draft.tool !== 'tool inválida') push(draft.tool, draft.args || {});
  const src = String(message.content || '');
  const draftStart = posicionToolDraft(src);
  if (draftStart >= 0) {
    const objectStart = src.indexOf('{', draftStart);
    if (objectStart >= 0) {
      let depth = 0, string = false, escaped = false, objectEnd = -1;
      for (let i = objectStart; i < src.length; i += 1) {
        const char = src[i];
        if (escaped) { escaped = false; continue; }
        if (char === '\\' && string) { escaped = true; continue; }
        if (char === '"') { string = !string; continue; }
        if (string) continue;
        if (char === '{') depth += 1;
        else if (char === '}' && --depth === 0) { objectEnd = i + 1; break; }
      }
      if (objectEnd > objectStart) {
        try {
          const parsed = JSON.parse(src.slice(objectStart, objectEnd));
          if (Array.isArray(parsed?.tools)) {
            for (const entry of parsed.tools) push(entry?.tool, entry?.args || {});
          } else push(parsed?.tool, parsed?.args || {});
        } catch (_) {}
      }
    }
  }
  const blocks = /\[tool_call:([^:\]\n]+):[^\]\n]+\]\s*\n([\s\S]*?)\n\[\/tool_call:[^\]]+\]/g;
  let match;
  while ((match = blocks.exec(src))) {
    let args = {};
    try { args = JSON.parse(match[2].trim()); } catch (_) {}
    push(match[1], args);
  }
  return calls;
}

const esMensajeInternoCloud = text => /^(?:Tool "[^"]+" result\b|\[tool(?::|-request)[^\]]*\]|\[AURORA (?:MULTIPART|CONTEXT (?:CAPSULE|CHECKPOINT))\b|\[Aurora (?:multipart:|Extension message:|continue the original task\.))/i.test(String(text || '').trim());

export function construirCapsulaCloud({
  paneId = 'cloud', convId = null, aiId = 'cloud', url = '', messages = historial.value,
  maxChars = COMPACTION_MAX_CHARS,
} = {}) {
  const heredados = [];
  const normales = [];
  const toolCalls = [];
  const toolTextsHeredados = [];
  const toolCallKeys = new Set();
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || message._internal) continue;
    if (String(message._paneId || '') !== String(paneId || '')) continue;
    if (convId != null && message._convId != null && String(message._convId) !== String(convId)) continue;
    if (message.role === 'compaction' && /^\[AURORA CONTEXT CAPSULE v1\]/.test(String(message.content || ''))) {
      const src = String(message.content || '');
      const dialogue = src.match(/\[NORMAL DIALOGUE\]\n([\s\S]*?)\n\n\[RECENT TOOL CALLS/u)?.[1] || '';
      const turns = /(?:^|\n\n)(USER|ASSISTANT):\n([\s\S]*?)(?=\n\n(?:USER|ASSISTANT):\n|$)/g;
      let turn;
      while ((turn = turns.exec(dialogue))) {
        const text = turn[2].replace(/\n\n\[Aurora omitted \d+ older normal turn\(s\) to respect the capsule budget\.\]$/, '').trim();
        if (text) heredados.push({ role: turn[1] === 'USER' ? 'user' : 'assistant', text });
      }
      const calls = src.match(/\[RECENT TOOL CALLS · RESULTS OMITTED\]\n([\s\S]*?)\n\n\[CONTINUATION\]/)?.[1] || '';
      for (const line of calls.split('\n')) {
        const encoded = line.match(/^\d+\.\s+(\{[\s\S]*\})$/)?.[1];
        if (!encoded) continue;
        try {
          const call = JSON.parse(encoded);
          const key = `${call.tool}\0${JSON.stringify(call.args || {})}`;
          if (!toolCallKeys.has(key)) { toolCallKeys.add(key); toolCalls.push(call); }
        } catch (_) {}
      }
      continue;
    }
    if (message.role === 'compaction' && /^\[AURORA CONTEXT CHECKPOINT v1\]/.test(String(message.content || ''))) {
      // En compactaciones sucesivas, el checkpoint anterior es lenguaje
      // natural ya depurado. Pi lo vuelve a resumir junto con los turnos
      // nuevos; no necesitamos reconstruir ni confiar en outputs de tools.
      const checkpointAnterior = String(message.content || '').trim();
      heredados.push({ role: 'assistant', text: checkpointAnterior });
      const section = checkpointAnterior.match(/TOOLS HISTÓRICAS[^\n]*:\n([\s\S]*?)\n\nInstrucción de continuidad registrada:/u)?.[1] || '';
      for (const line of section.split('\n')) {
        const historical = line.match(/^-\s+(.+)$/)?.[1]?.trim();
        if (historical && historical !== '(ninguna)' && !toolTextsHeredados.includes(historical)) {
          toolTextsHeredados.push(historical);
        }
      }
      continue;
    }
    for (const call of toolCallsDeMensaje(message)) {
      const key = `${call.tool}\0${JSON.stringify(call.args || {})}`;
      if (toolCallKeys.has(key)) continue;
      toolCallKeys.add(key);
      toolCalls.push(call);
    }
    if (!['user', 'assistant'].includes(message.role)) continue;
    if (message._via === 'pi-tool' || (message._toolVisual && !message._toolText)) continue;
    let text = String(message._toolText || message.content || '').trim();
    if (!text || esMensajeInternoCloud(text)) continue;
    if (message.role === 'assistant') {
      const separated = separarToolDraft(text);
      if (separated.draft) text = separated.texto;
    }
    if (!text || esMensajeInternoCloud(text)) continue;
    if (detectProviderConstraint(text)?.kind === 'conversation_limit') continue;
    normales.push({ role: message.role, text });
  }

  const dialogoNormal = [...heredados, ...normales];
  const toolsRecientes = toolCalls.slice(-COMPACTION_MAX_TOOL_CALLS);
  const toolSection = toolsRecientes.map((call, index) => {
    let encoded = JSON.stringify({ tool: call.tool, args: call.args });
    if (encoded.length > 4000) encoded = `${encoded.slice(0, 2800)}…[${encoded.length - 4000} chars omitted]…${encoded.slice(-1200)}`;
    return `${index + 1}. ${encoded}`;
  }).join('\n');
  const header = `[AURORA CONTEXT CAPSULE v1]\n`
    + `Provider: ${aiId}\nSource: ${url || '(unknown)'}\n`
    + 'This is a continuity handoff, not a new task. Reconstruct the working state and continue the original work. '
    + 'Do not merely summarize the capsule. Tool results were intentionally omitted. Recent tool calls are evidence '
    + 'of requested actions only: do not assume success and do not rerun them solely because they are listed.\n\n';
  const footer = `\n\n[RECENT TOOL CALLS · RESULTS OMITTED]\n${toolSection || '(none)'}\n\n`
    + '[CONTINUATION]\nContinue from the latest normal exchange. If an exact result is required but absent, inspect current state with the appropriate tool instead of inventing it.\n'
    + '[END AURORA CONTEXT CAPSULE]';
  const room = Math.max(4000, Number(maxChars || COMPACTION_MAX_CHARS) - header.length - footer.length);
  const format = item => `${item.role === 'user' ? 'USER' : 'ASSISTANT'}:\n${item.text}`;
  const chosen = [];
  let used = 0;
  // Conservar el arranque para retener el objetivo original y llenar el resto
  // desde el final, donde vive el estado operativo más fresco.
  for (const item of dialogoNormal.slice(0, 2)) {
    const text = format(item).slice(0, Math.min(8000, room));
    if (used + text.length > room) break;
    chosen.push({ index: dialogoNormal.indexOf(item), text }); used += text.length + 2;
  }
  for (let i = dialogoNormal.length - 1; i >= 2; i -= 1) {
    const text = format(dialogoNormal[i]);
    if (used + text.length + 2 > room) continue;
    chosen.push({ index: i, text }); used += text.length + 2;
  }
  chosen.sort((a, b) => a.index - b.index);
  const omitted = Math.max(0, dialogoNormal.length - chosen.length);
  const dialogue = chosen.map(item => item.text).join('\n\n')
    + (omitted ? `\n\n[Aurora omitted ${omitted} older normal turn(s) to respect the capsule budget.]` : '');
  const capsule = `${header}[NORMAL DIALOGUE]\n${dialogue || '(none)'}${footer}`;
  // El presupuesto que ya eligió `chosen` mantiene objetivo + cola reciente y
  // garantiza que el request a Pi permanezca acotado. `recent_context` se
  // conserva aparte, literalmente, para que el traspaso no pierda el último
  // intercambio aunque Pi lo resuma con otras palabras.
  const materialDialogue = chosen.map(item => {
    const original = dialogoNormal[item.index] || {};
    return { role: original.role, text: String(original.text || '').slice(0, 12000) };
  });
  const historicalTools = [...toolTextsHeredados, ...toolsRecientes.map(call => `${call.tool}(${argsCompactos(call.args)})`)]
    .filter((value, index, values) => values.indexOf(value) === index)
    .slice(-COMPACTION_MAX_TOOL_CALLS);
  const material = {
    version: 1,
    provider: String(aiId || 'cloud'),
    source: String(url || ''),
    dialogue: materialDialogue,
    omitted_turns: omitted,
    recent_context: normales.slice(-4).map(item => ({
      role: item.role, text: String(item.text || '').slice(0, 4000),
    })),
    historical_tools: historicalTools,
  };
  return {
    capsule, material, normalTurns: dialogoNormal.length, includedTurns: chosen.length,
    omittedTurns: omitted, toolCalls: toolsRecientes.length,
    sourceChars: dialogoNormal.reduce((sum, item) => sum + item.text.length, 0),
    capsuleChars: capsule.length,
  };
}

function listaCheckpoint(titulo, values) {
  const clean = Array.isArray(values) ? values.map(value => String(value || '').trim()).filter(Boolean) : [];
  return `${titulo}:\n${clean.length ? clean.map(value => `- ${value}`).join('\n') : '- (ninguno)'}`;
}

export function formatearCheckpointCloud(checkpoint = {}, material = {}, { continueNow = false } = {}) {
  const recent = Array.isArray(material.recent_context) ? material.recent_context : [];
  const tools = Array.isArray(material.historical_tools) ? material.historical_tools : [];
  const recentText = recent.length
    ? recent.map(item => `${item.role === 'user' ? 'USUARIO' : 'ASISTENTE'}: ${String(item.text || '').trim()}`).join('\n\n')
    : '(ninguno)';
  const continuation = continueNow
    ? 'Continúa ahora desde la tarea actual. Inspecciona el estado real antes de asumir resultados ausentes.'
    : 'Restaura este contexto, confirma brevemente que está listo y espera el siguiente mensaje del usuario. No ejecutes tools todavía.';
  return `[AURORA CONTEXT CHECKPOINT v1]\n`
    + 'Este es un traspaso autoritativo preparado por Aurora desde una conversación anterior. '
    + 'No es una nueva tarea. Los resultados de tools fueron excluidos deliberadamente.\n\n'
    + `Objetivo:\n${String(checkpoint.objective || '(no identificado)')}\n\n`
    + `${listaCheckpoint('Preferencias y restricciones', checkpoint.user_preferences)}\n\n`
    + `${listaCheckpoint('Decisiones', checkpoint.decisions)}\n\n`
    + `${listaCheckpoint('Trabajo afirmado como completado en el diálogo', checkpoint.completed)}\n\n`
    + `${listaCheckpoint('Pendiente / sin resolver', checkpoint.unresolved)}\n\n`
    + `Tarea actual:\n${String(checkpoint.current_task || '(no identificada)')}\n\n`
    + `Último contexto normal sin resumir:\n${recentText}\n\n`
    + `TOOLS HISTÓRICAS — REGISTRO INFORMATIVO, NO EJECUTAR:\n${tools.length ? tools.map(value => `- ${value}`).join('\n') : '- (ninguna)'}\n\n`
    + `Instrucción de continuidad registrada:\n${String(checkpoint.continuation_instruction || '(ninguna)')}\n\n`
    + `${continuation}\n[END AURORA CONTEXT CHECKPOINT]`;
}

const pausaCompactacion = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function compactarConversacionCloud({
  aiId, url, paneId = 'cloud', tabId = null, convId = null,
  reason = 'manual', messages = historial.value,
} = {}) {
  if (cloudPaneGenerando(paneId)) return { ok: false, reason: 'provider_busy', error: 'La sesión todavía está trabajando.' };
  const readiness = await compactionReadyCloudCdp(aiId, url, paneId, tabId).catch(error => ({
    ok: false, ready: false, error: error?.message || String(error),
  }));
  if (!readiness?.ok || readiness.ready !== true) {
    return {
      ok: false,
      reason: readiness?.reason || 'agentic_cycle_pending',
      error: readiness?.error || 'Aurora todavía tiene ejecución, entrega o steering pendiente en esta sesión.',
      pending: readiness?.pending || [],
    };
  }
  const built = construirCapsulaCloud({ paneId, convId, aiId, url, messages });
  if (!built.normalTurns) return { ok: false, reason: 'empty_context', error: 'No hay conversación normal para compactar.' };
  emitirEstadoSesion('aurora:cloud-compaction-start', { paneId, aiId, reason, ...built });

  const pi = await postJSON('/cloud-agent/compact', { material: built.material }).catch(error => ({
    ok: false, error: error?.message || String(error),
  }));
  if (!pi?.ok || !pi.checkpoint) {
    const failed = { ok: false, reason: 'pi_compaction_failed', error: pi?.error || 'Pi no produjo un checkpoint válido.' };
    emitirEstadoSesion('aurora:cloud-compaction-end', { paneId, aiId, ...failed });
    return failed;
  }
  const checkpointText = formatearCheckpointCloud(pi.checkpoint, built.material, {
    continueNow: reason !== 'manual',
  });
  // Guardar ANTES de navegar. Si abrir o transferir falla, el checkpoint sigue
  // disponible desde la conversación vieja para inspección o reintento.
  const oldConvId = convId || await asegurarConversacion(aiId, url);
  const checkpointSaved = oldConvId ? await persistir(oldConvId, 'compaction', checkpointText) : false;
  if (oldConvId && !checkpointSaved) {
    const failed = { ok: false, reason: 'checkpoint_persist_failed', error: 'No se pudo guardar el checkpoint antes de abrir el chat nuevo.' };
    emitirEstadoSesion('aurora:cloud-compaction-end', { paneId, aiId, ...failed });
    return failed;
  }
  const fresh = await newConversationCloudCdp(aiId, url, paneId, tabId);
  if (!fresh?.ok) {
    const failed = { ok: false, reason: fresh?.reason || 'new_conversation_failed', error: fresh?.error || 'El proveedor no abrió una conversación nueva.' };
    emitirEstadoSesion('aurora:cloud-compaction-end', { paneId, aiId, ...failed });
    return failed;
  }
  let state = null;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await pausaCompactacion(250);
    state = await estadoCloudCdp(aiId, { targetUrl: '', paneId, tabId, timeoutMs: 5000 }).catch(() => null);
    if (state?.ok && state.composer && !state.generating
        && (String(state.url || '') !== String(url || '') || attempt >= 5)) break;
  }
  if (!state?.ok || !state.composer) {
    const failed = { ok: false, reason: 'new_conversation_not_ready', error: 'El composer del chat nuevo no quedó listo.' };
    emitirEstadoSesion('aurora:cloud-compaction-end', { paneId, aiId, ...failed });
    return failed;
  }
  const newUrl = state.url || url;
  const newConvId = await asegurarConversacion(aiId, newUrl);
  if (newConvId) window.dispatchEvent(new CustomEvent('aurora:cloud-conv-resolved', { detail: { url: newUrl, convId: newConvId, paneId } }));
  const continuation = await enviarACloud({
    iframe: null, texto: checkpointText, aiId, url: newUrl, paneId, tabId,
    origin: 'compaction', internalContext: true, allowAutoCompaction: false,
  });
  if (!continuation?.ok) {
    const failed = {
      ok: false, reason: 'continuation_failed',
      error: continuation?.text || 'La cápsula llegó al chat nuevo, pero el proveedor no confirmó la continuación.',
      oldUrl: url, url: continuation?.url || newUrl, convId: continuation?.convId || newConvId,
    };
    emitirEstadoSesion('aurora:cloud-compaction-end', { paneId, aiId, ...failed });
    return failed;
  }
  const finalConvId = continuation?.convId || newConvId;
  let historyLinked = true;
  if (oldConvId && finalConvId && String(oldConvId) !== String(finalConvId)) {
    const linked = await putJSON(`/db/llm/cloud/conversaciones/${oldConvId}/compaction`, {
      next_conv_id: finalConvId,
    }).catch(() => null);
    historyLinked = linked?.ok === true;
  }
  agregar({
    role: 'compaction', content: checkpointText, checkpoint: pi.checkpoint,
    tokensBefore: Math.ceil(built.sourceChars / 4), _paneId: paneId, _convId: finalConvId,
  });
  if (finalConvId) await persistir(finalConvId, 'compaction', checkpointText);
  const result = {
    ok: true, reason: 'compacted', oldUrl: url, url: continuation?.url || newUrl,
    convId: finalConvId, historyLinked,
    warning: historyLinked ? '' : 'La continuidad fue entregada, pero no se pudo enlazar la cadena en el historial.',
    checkpoint: pi.checkpoint, checkpointChars: checkpointText.length, ...built,
  };
  emitirEstadoSesion('aurora:cloud-compaction-end', { paneId, aiId, ...result });
  return result;
}

export async function enviarACloud({ iframe, texto, aiId, url, images, files, paneId = 'cloud', tabId = null, duoContext = '' }) {
  // Fase 3: entrega de un turno Cloud legacy (adjuntos, Duo no convergido). Un
  // solo round-trip por CDP: sin loop de tools (el ejecutor agéntico se extrajo
  // del repo), sin primer, sin journal. Los envíos de texto de sesiones del
  // deck van por Pi (ver ai-chat.js `converged`).
  void iframe;
  if (_cloudRunsActivas.has(paneId)) throw new Error(`La sesión ${paneId} ya está trabajando.`);
  const externalTabId = tabId != null && Number.isInteger(Number(tabId)) ? Number(tabId) : null;
  // estadoCloudCdp sólo servía para refinar una URL de home vieja. Si ya
  // tenemos un hilo concreto (/c/, /app/, /chat/s/...), es un roundtrip CDP
  // de ~300 ms en el camino crítico que no aporta nada. El target CDP se
  // resuelve por paneId, no por esta URL.
  const yaEsHilo = /\/(c|app|chat|a|g|share|s)\/[^/]/.test(String(url || ''));
  if (externalTabId == null && !yaEsHilo) {
    const est = await estadoCloudCdp(aiId, { targetUrl: url, paneId, tabId: null }).catch(() => null);
    if (est?.ok && est.url) url = est.url;
  }
  const convId = await asegurarConversacion(aiId, url);
  if (convId) window.dispatchEvent(new CustomEvent('aurora:cloud-conv-resolved', { detail: { url, convId, paneId } }));

  const userMsg = agregar({
    role: 'user', content: texto,
    _imagenes: images?.length ? images : undefined,
    _adjuntos: files?.length || undefined,
    _convId: convId, _paneId: paneId,
  });
  persistir(convId, 'user', texto).catch(() => {});

  const runController = new AbortController();
  const runActiva = { controller: runController, turnId: nuevoTurnId(), requestId: `${nuevoTurnId()}:ask` };
  _cloudRunsActivas.set(paneId, runActiva);
  cargando.value = true;
  cloudGenerando.value = true;
  // Sacar el pane del throttling geométrico mientras dura el turno: si está
  // parkeado (colapsado / otra sesión visible), el clip a 1px hace que las
  // lecturas CDP del DOM lleguen vacías -> "no emitió respuesta". El bridge lo
  // deja con intersección real pero casi invisible; se restaura en el finally.
  if (externalTabId == null) {
    try { window.parent?.postMessage({ type: 'AURORA_LLM_WAKE', id: paneId }, '*'); } catch (_) {}
  }
  emitirEstadoSesion('aurora:cloud-session-run', { paneId, aiId, turnId: runActiva.turnId, status: 'running', origin: 'user' });

  const placeholder = agregar({ role: 'assistant', content: '', _via: 'direct-ai', _convId: convId, _paneId: paneId });
  let assistantUiId = placeholder?._uiId || null;
  const thr = throttleContenido(assistantUiId, paneId);
  try {
    const r = await conTiempoMaximo(askCloudCdp(aiId, texto, {
      signal: runController.signal,
      timeoutMs: CLOUD_ITERATION_TIMEOUT_MS,
      arranqueMs: 45000,
      targetUrl: url, paneId, tabId: externalTabId,
      images, files,
      requestId: runActiva.requestId,
      onChunk: t => thr.push(t),
    }).catch(() => null), CLOUD_ITERATION_TIMEOUT_MS, 'cloud_iteration_timeout', () => {
      stopCloudCdp(aiId, url, paneId, externalTabId).catch(() => {});
    });
    if (runController.signal.aborted) throw new DOMException('Ejecución cancelada', 'AbortError');
    thr.flush();
    assistantUiId = thr.currentUiId() || assistantUiId;
    // El throttle puede haber creado su propio mensaje: asegurar que lleve el
    // _convId correcto para que el dedup contra el historial hidratado desde
    // la DB no lo trate como distinto y lo duplique en el transcript.
    if (convId != null && assistantUiId) actualizarMensaje(assistantUiId, { _convId: convId });

    if (!r?.ok || !String(r.text || '').trim()) {
      const motivo = r?.reason === 'cdp_challenge' ? 'security_challenge'
        : (r?.diagnostic || r?.reason || 'sin respuesta del proveedor');
      actualizarMensaje(assistantUiId, { content: `Error: ${aiId} no emitió una respuesta válida.` });
      emitirEstadoSesion('aurora:cloud-session-complete', {
        paneId, aiId, convId, turnId: runActiva.turnId, status: 'error',
        preview: String(motivo).slice(0, 240), response: String(motivo),
      });
      return { ok: false, text: r?.text || String(motivo), reason: r?.reason, convId, paneId, aiId, url };
    }

    const final = r.text.trim();
    actualizarMensaje(assistantUiId, { content: final, _providerTurnId: r.turnId || undefined });
    await persistir(convId, 'assistant', final, { providerTurnId: r.turnId || undefined });
    emitirEstadoSesion('aurora:cloud-session-complete', {
      paneId, aiId, convId, turnId: runActiva.turnId, status: 'ok',
      preview: final.slice(0, 240), response: final,
    });
    return { ok: true, text: final, turnId: r.turnId || '', userTurnId: r.userTurnId || '', convId, paneId, tabId, aiId, url };
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (assistantUiId) {
        const arr = historial.value;
        const msg = arr.find(m => m._uiId === assistantUiId);
        if (msg?.role === 'assistant' && !(msg.content || '').trim()) {
          historial.value = arr.filter(m => m._uiId !== assistantUiId);
        }
      }
      throw err;
    }
    actualizarMensaje(assistantUiId, { content: 'Error: ' + (err?.message || err) });
    emitirEstadoSesion('aurora:cloud-session-complete', {
      paneId, aiId, convId, turnId: runActiva.turnId, status: 'error',
      preview: String(err?.message || err).slice(0, 240), response: String(err?.message || err),
    });
    return { ok: false, text: String(err?.message || err), convId, paneId, aiId, url };
  } finally {
    if (_cloudRunsActivas.get(paneId) === runActiva) _cloudRunsActivas.delete(paneId);
    _cloudRunReciente.set(paneId, Date.now());
    // Sync inmediato: durante el turno el poll estaba en pausa (generating) y el
    // de 12 s tardaría. Trae el resultado de la tool a su tarjeta pendiente.
    // Corre antes del SLEEP para leer el iframe sin re-throttlearlo.
    if (externalTabId == null) {
      Promise.resolve()
        .then(() => sincronizarConversacionCloud({ aiId, url, paneId, tabId: null }))
        .catch(() => {});
    }
    // Restaurar el parking del pane (si no quedó otro turno vivo en él).
    if (externalTabId == null && !_cloudRunsActivas.has(paneId)) {
      try { window.parent?.postMessage({ type: 'AURORA_LLM_SLEEP', id: paneId }, '*'); } catch (_) {}
    }
    cargando.value = _cloudRunsActivas.size > 0;
    cloudGenerando.value = _cloudRunsActivas.size > 0;
    if (!runController.signal.aborted) {
      emitirEstadoSesion('aurora:cloud-session-run', { paneId, aiId, convId, turnId: runActiva.turnId, status: 'idle' });
    }
    if (assistantUiId) {
      const arr = historial.value;
      const msg = arr.find(m => m._uiId === assistantUiId);
      if (msg?.role === 'assistant' && msg._via === 'direct-ai' && !(msg.content || '').trim()) {
        historial.value = arr.filter(m => m._uiId !== assistantUiId);
      }
    }
  }
}

import { signal } from '../../../../store.js';
import { BASE, hdrs } from '../../../../components/shared/api.js';
import { estimatePersistedMessageTokens } from './token-usage.js';
import { fetchPiHistory } from '../../../../components/shared/ai-chat-ws.js';
import { piSessionTranscript } from './pi-session-transcript.js';
import { modeloSeleccionado } from './parametros.js';

export const historial        = signal([]);
export const streamingActual  = signal('');
export const thinkingActual   = signal('');
export const toolEvents       = signal([]);
export const cargando         = signal(false);
export const cloudGenerando   = signal(false);

let _uiSeq = 0;

export function crearUiIdMensaje(prefijo = 'msg') {
  try {
    const uuid = globalThis.crypto?.randomUUID?.();
    if (uuid) return `${prefijo}:${uuid}`;
  } catch (_) {}
  _uiSeq += 1;
  return `${prefijo}:${Date.now().toString(36)}:${_uiSeq.toString(36)}`;
}

export function asegurarUiIdMensaje(msg, prefijo = 'msg') {
  if (typeof msg?._uiId === 'string' && msg._uiId) return msg._uiId;
  const dbId = msg?.id ?? msg?.mensaje_id;
  if (dbId !== undefined && dbId !== null && dbId !== '') return `db:${dbId}`;
  return crearUiIdMensaje(prefijo);
}

export function registrarToolEvent(evento) {
  toolEvents.value = [...toolEvents.value, { ...evento, ts: Date.now() }];
}

export function limpiarStream() {
  streamingActual.value = '';
  thinkingActual.value  = '';
  toolEvents.value      = [];
}

function normalizeMensaje(m) {
  const role = m.role ?? m.rol ?? 'assistant';
  const content = m.content ?? m.contenido ?? m.texto ?? '';
  const tsRaw = m.ts ?? m.creado_en ?? Date.now();
  const ts = tsRaw < 1000000000000 ? tsRaw * 1000 : tsRaw;
  const estructura = m.estructura ?? m._piTurn ?? null;
  const normalizado = { ...m, role, content, ts, _piTurn: estructura };
  return { ...normalizado, _uiId: asegurarUiIdMensaje(normalizado) };
}

function appendIfNotLast(msg) {
  const normalizado = normalizeMensaje(msg);
  const arr = historial.value;
  const last = arr[arr.length - 1];
  if (last && last.role === normalizado.role && last.content === normalizado.content) {
    const combinado = { ...last, ...normalizado, _uiId: last._uiId || normalizado._uiId };
    historial.value = [...arr.slice(0, -1), combinado];
    return combinado;
  }
  historial.value = [...arr, normalizado];
  return normalizado;
}

let _historyLoadSeq = 0;
export async function cargarMensajes(chatId) {
  const load = ++_historyLoadSeq;
  if (!chatId) {
    historial.value = [];
    return;
  }

  try {
    const snapshot = await fetchPiHistory(chatId);
    if (load !== _historyLoadSeq) return;
    if (snapshot.mapped) {
      historial.value = piSessionTranscript(snapshot);
      if (snapshot.model?.provider && snapshot.model?.id) {
        modeloSeleccionado.value = `${snapshot.model.provider}::${snapshot.model.id}`;
      }
      return;
    }
  } catch (error) {
    console.warn('No se pudo recuperar el historial Pi:', error);
    if (load !== _historyLoadSeq) return;
    globalThis.Toast?.show?.('No se pudo leer Pi. Se muestra la copia guardada en Aurora.', 'warning', 4500);
  }
  try {
    const res = await fetch(`${BASE}/db/chats/${chatId}/mensajes`, { headers: hdrs() });
    if (res.ok) {
      const rows = await res.json();
      if (load === _historyLoadSeq) historial.value = Array.isArray(rows) ? rows.map(normalizeMensaje) : [];
    }
  } catch {}
}

export async function guardarMensaje(chatId, rol, texto, estructura = null) {
  if (!chatId || !texto) return null;

  const localMsg = normalizeMensaje({ role: rol, content: texto, ts: Date.now(), estructura });

  try {
    const res = await fetch(`${BASE}/db/chats/mensajes`, {
      method: 'POST',
      headers: hdrs(),
      body: JSON.stringify({
        chat_id: Number(chatId),
        rol,
        contenido: texto,
        estructura,
        tokens_est: estimatePersistedMessageTokens(rol, texto, estructura),
      }),
    });

    if (res.ok) {
      let persistido = null;
      try { persistido = await res.json(); } catch (_) {}
      const conDb = persistido && typeof persistido === 'object'
        ? normalizeMensaje({ ...localMsg, ...persistido, _uiId: localMsg._uiId })
        : localMsg;
      return appendIfNotLast(conDb);
    }
  } catch {}

  return null;
}

export async function borrarMensaje(mensajeId) {
  if (!mensajeId) return false;
  try {
    const res = await fetch(`${BASE}/db/chats/mensajes/${mensajeId}`, {
      method: 'DELETE',
      headers: hdrs(),
    });
    if (!res.ok) return false;
    historial.value = historial.value.filter(m => m.id !== mensajeId);
    return true;
  } catch {
    return false;
  }
}

export function agregarMensajeLocal(rol, texto) {
  return appendIfNotLast({ role: rol, content: texto, ts: Date.now() });
}

export function agregarMensajeRico(msg) {
  return appendIfNotLast({ ts: Date.now(), ...msg });
}

const _cacheRico = new Map();
const _CACHE_RICO_MAX = 300;

export function parsearMensajeRico(content) {
  if (!content) return [];
  const hit = _cacheRico.get(content);
  if (hit !== undefined) return hit;
  const res = _parsearMensajeRico(content);
  if (_cacheRico.size >= _CACHE_RICO_MAX) _cacheRico.delete(_cacheRico.keys().next().value);
  _cacheRico.set(content, res);
  return res;
}

function _parsearMensajeRico(content) {
  const partes = [];
  const lineas = content.split('\n');
  const esInicioEstructurado = linea =>
    linea === '[thinking]' || linea.startsWith('[tool_call:') || linea.startsWith('[tool_result:');
  let i = 0;
  while (i < lineas.length) {
    const linea = lineas[i];
    if (linea.startsWith('[thinking]')) {
      const contenido = [];
      i++;
      while (i < lineas.length && lineas[i] !== '[/thinking]') {
        contenido.push(lineas[i]);
        i++;
      }
      partes.push({ tipo: 'thinking', contenido: contenido.join('\n').trim() });
      i++;
    } else if (linea.startsWith('[tool_call:')) {
      const cierre = linea.lastIndexOf(']');
      const interior = linea.slice('[tool_call:'.length, cierre);
      const nombre_tid = interior.split(':');
      const nombre = nombre_tid[0];
      const tid = nombre_tid[1] || '';
      const contenido = [];
      i++;
      while (i < lineas.length && lineas[i] !== `[/tool_call:${nombre}${tid ? ':' + tid : ''}]` && lineas[i] !== `[/tool_call:${nombre}]`) {
        contenido.push(lineas[i]);
        i++;
      }
      partes.push({ tipo: 'tool_call', nombre, id: tid || null, args: contenido.join('\n').trim() });
      i++;
    } else if (linea.startsWith('[tool_result:')) {
      const cierre = linea.lastIndexOf(']');
      const interior = linea.slice('[tool_result:'.length, cierre);
      const partes_int = interior.split(':');
      const es_error = partes_int.includes('error');
      const nombre = partes_int[0];
      const tid = partes_int[1] || '';
      const contenido = [];
      i++;
      while (i < lineas.length && lineas[i] !== `[/tool_result:${nombre}${tid ? ':' + tid : ''}]` && lineas[i] !== `[/tool_result:${nombre}]`) {
        contenido.push(lineas[i]);
        i++;
      }
      partes.push({ tipo: 'tool_result', nombre, id: tid || null, output: contenido.join('\n').trim(), isError: es_error });
      i++;
    } else if (linea.trim()) {
      const contenido = [];
      while (i < lineas.length && !esInicioEstructurado(lineas[i])) {
        contenido.push(lineas[i]);
        i++;
      }
      const texto = contenido.join('\n').trim();
      if (texto) partes.push({ tipo: 'text', contenido: texto });
    } else {
      i++;
    }
  }
  return partes.filter(p => p.contenido || p.tipo !== 'text');
}

export function combinarPartesRicas(partes) {
  const combinado = [];
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i];
    if (p.tipo !== 'tool_call') {
      combinado.push(p);
      continue;
    }
    const siguiente = partes[i + 1];
    const conResultado = siguiente && siguiente.tipo === 'tool_result' && siguiente.nombre === p.nombre;
    combinado.push({
      tipo: 'tool',
      nombre: p.nombre,
      args: p.args,
      output: conResultado ? siguiente.output : null,
      isError: conResultado ? siguiente.isError : false,
    });
    if (conResultado) i++;
  }
  return combinado;
}

export function limpiarHistorial() {
  ++_historyLoadSeq;
  historial.value = [];
  limpiarStream();
}

// Agrupa terminales CONSECUTIVOS en un solo bloque visible.
//
// El chat puede encadenar 10 `!comando` seguidos (por ejemplo, varios
// `!pi --version` mientras se depura). Mostrarlos como 10 cards sueltas es
// ruido: no hay diálogo entre ellos, es UNA sesión de terminal. La regla es
// simple: mientras el rol sea `terminal` sin interrupción, se acumulan en un
// mismo grupo; cualquier mensaje no-terminal corta el grupo y abre uno nuevo
// si después vuelven a aparecer terminales. El grupo se materializa como un
// mensaje sintético `role:'terminal'` con `_terminales` (array); el render
// distingue 1 vs N para no cambiar el caso simple.
export function agruparTerminales(mensajes) {
  const out = [];
  let grupo = null;
  for (const msg of mensajes || []) {
    if (msg?.role === 'terminal') {
      if (!grupo) {
        grupo = { ...msg, _terminales: [msg] };
        out.push(grupo);
      } else {
        grupo._terminales = [...grupo._terminales, msg];
        // El grupo hereda el timestamp del último comando: así el orden
        // relativo con los mensajes vecinos sigue siendo el correcto.
        grupo.ts = msg.ts ?? grupo.ts;
      }
      continue;
    }
    grupo = null;
    out.push(msg);
  }
  return out;
}

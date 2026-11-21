
const html = (...args) => globalThis.html(...args);

import { PiToolExecution } from '../ai-chat/PiToolExecution.js';

const ICONOS = { read: '◫', artifact_list: '☷', artifact_read: '▤', bash: '›_', edit: '✎', write: '＋', panel_send: '⇢', forge_submit: '⚒', view_describe: '⌘', view_invoke: '⌁' };
const FASES = {
  preparing: ['Preparando', 'text-sky-300', 'bg-sky-400'],
  ready: ['Lista', 'text-violet-300', 'bg-violet-400'],
  running: ['Ejecutando', 'text-amber-300', 'bg-amber-400'],
  waiting: ['En espera', 'text-orange-300', 'bg-orange-400'],
  success: ['Completada', 'text-emerald-300', 'bg-emerald-400'],
  error: ['Error', 'text-red-300', 'bg-red-400'],
};

function valorParcial(texto, clave) {
  const m = texto.match(new RegExp(`"${clave}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)`, 's'));
  if (!m) return '';
  try { return JSON.parse(`"${m[1].replace(/"$/, '')}"`); } catch { return m[1].replace(/\\n/g, '↵ '); }
}

const PATRON_TOOL_DRAFT = /(?:^|```(?:json|pitool)?\s*)(?:json\s*)?\{?\s*"(?:tool|mode)"\s*:/i;

// Cuenta llaves respetando strings: true si el objeto JSON que arranca en el
// primer '{' cierra dentro del tramo (el modelo terminó de emitirlo).
function jsonCompleto(tramo, desde) {
  const idx = tramo.slice(desde).search(/\{/);
  if (idx < 0) return false;
  let depth = 0, str = false, esc = false;
  for (const ch of tramo.slice(desde + idx)) {
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === '"') { str = !str; continue; }
    if (str) continue;
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return true;
  }
  return false;
}

// Última coincidencia, no la primera: el thinking del modelo suele mencionar
// o citar un tool call anterior en prosa/ejemplo (p.ej. "el intento previo
// {"tool":"bash",...} falló") antes del pedido real más abajo. Buscar
// la primera coincidencia agarraba esa mención y descartaba todo lo que
// venía después como si no existiera — thinking y texto real desaparecían
// y la tarjeta mostraba el tool equivocado.
export function posicionToolDraft(texto) {
  const src = String(texto || '');
  const global = new RegExp(PATRON_TOOL_DRAFT.source, 'gi');
  let ultimo = -1, m;
  while ((m = global.exec(src))) {
    ultimo = m.index;
    if (global.lastIndex === m.index) global.lastIndex++;
  }
  return ultimo;
}

export function detectarToolDraft(texto = '') {
  if (!PATRON_TOOL_DRAFT.test(String(texto))) return null;
  const inicio = posicionToolDraft(texto);
  if (inicio < 0) return null;
  const tramo = texto.slice(inicio);
  const tool = tramo.match(/"tool"\s*:\s*"([^"\\]{1,32})/i)?.[1]?.toLowerCase();
  if (!tool) return { tool: 'tool', status: 'preparing', summary: 'Leyendo solicitud…' };
  const path = valorParcial(tramo, 'path');
  const command = valorParcial(tramo, 'command') || valorParcial(tramo, 'cmd');
  const content = valorParcial(tramo, 'content');
  const to = valorParcial(tramo, 'to');
  const message = valorParcial(tramo, 'message');
  let completa = false;
  const idx = tramo.search(/\{\s*"tool"/);
  if (idx >= 0) {
    let depth = 0, str = false, esc = false;
    for (const ch of tramo.slice(idx)) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') { str = !str; continue; }
      if (str) continue;
      if (ch === '{') depth++;
      if (ch === '}' && --depth === 0) { completa = true; break; }
    }
  }
  const summary = tool === 'panel_send'
    ? `→ ${to || 'panel'}${message ? ` · ${message.replace(/\s+/g, ' ').slice(0, 120)}` : ''}`
    : tool === 'forge_submit'
    ? `${valorParcial(tramo, 'name') || 'Paquete Forge'} · validando contrato y código`
    : tool === 'view_describe' || tool === 'view_invoke'
    ? `${valorParcial(tramo, 'view') || 'vista'}${valorParcial(tramo, 'action') ? ` · ${valorParcial(tramo, 'action')}` : ''}`
    : path || command || (content
      ? `${content.length.toLocaleString()} caracteres recibidos`
      : completa ? 'Argumentos listos' : 'Recibiendo argumentos…');
  return { tool, status: completa ? 'ready' : 'preparing', path, command, size: content.length, summary };
}

// Separa la prosa del bloque de tool: "Voy a correr X\n\n```json\n{"tool":...}"
// -> { draft, texto: "Voy a correr X" }. Fuente única para el stream (cloud.js)
// y para la hidratación desde DB (ai-chat.js): sin esto el turno tool_call
// revivía como bloque JSON crudo en vez de tarjeta nativa.
export function separarToolDraft(texto = '') {
  const src = String(texto || '');
  const draft = detectarToolDraft(src);
  if (!draft) return { draft: null, texto: '' };
  const inicio = posicionToolDraft(src);
  return { draft, texto: inicio > 0 ? src.slice(0, inicio).trim() : '' };
}

export function toolVisual({ tool, args = {}, status = 'running', result, error, paneId, quien, runId } = {}) {
  const fallo = error || result?.is_error || result?.ok === false;
  const path = args.path || '';
  return {
    tool: tool || 'tool', args, path, command: args.command || args.cmd || '', paneId, quien, runId,
    size: typeof args.content === 'string' ? args.content.length : 0,
    summary: tool === 'panel_send'
      ? `→ ${args.to || 'panel'} · ${String(args.message || '').replace(/\s+/g, ' ').slice(0, 120)}`
      : tool === 'forge_submit'
      ? `${args.manifest?.name || 'Paquete Forge'}@${args.manifest?.version || '?'}`
      : tool === 'view_describe' || tool === 'view_invoke'
      ? `${args.view || 'Aurora'}${args.action ? ` · ${args.action}` : ''}`
      : '',
    status: fallo ? 'error' : status,
    output: error || result?.output || result?.error || '',
    artifact: !fallo && status === 'success' && path && (tool === 'write' || tool === 'edit') ? { path, type: extension(path) } : null,
  };
}

// El resultado de una tool vuelve al proveedor como un mensaje de usuario
// corriente: esas webs no exponen canal de tools, asi que Vigilia lo escribe
// en el chat. Al espejar el hilo ese turno llegaba con rol 'user' y se
// renderizaba como si lo hubiera tipeado la persona. Se reconoce por la
// cabecera que arma el router y se pinta con la misma tarjeta que los pi-tool.
const CABECERA_RESULTADO = /^\[tool:([^\s\]]+)([^\]]*)\]\n?/;
const CABECERA_MULTI = /^\[tools\s*·\s*(\d+)([^\]]*)\]\n?/i;
const PREFIJO_REPARADO = /^\[tool-request FIXED\][\s\S]*?\n\n/;
// Rechazo: Aurora no pudo ejecutar la tool y le pide a la IA que reemita el JSON.
const CABECERA_RECHAZO = /^\[tool-request ERROR(?:\s*·\s*([^\]]*))?\]\n?/i;
const INSTRUCCION_RECUPERACION = /\n\[Aurora tool fix json\]/i;

// Etiqueta corta de la reparación que Aurora ya aplicó (el prefijo FIXED).
function etiquetaReparo(nota) {
  if (!nota) return '';
  return 'JSON auto-cerrado';
}

export function detectarToolResultado(texto = '') {
  const src = String(texto || '').trimStart();
  const reparoMatch = src.match(PREFIJO_REPARADO);
  const reparado = !!reparoMatch;
  const notaReparo = etiquetaReparo(reparoMatch?.[0]);
  const cuerpo = reparado ? src.slice(reparoMatch[0].length) : src;

  const rechazo = cuerpo.match(CABECERA_RECHAZO);
  if (rechazo) {
    let salida = cuerpo.slice(rechazo[0].length);
    const cutInstr = salida.search(INSTRUCCION_RECUPERACION);
    if (cutInstr >= 0) salida = salida.slice(0, cutInstr);
    const corte = salida.lastIndexOf('\n[Aurora');
    if (corte >= 0) salida = salida.slice(0, corte);
    return {
      tool: 'tool_request', args: {}, path: '', command: '', size: 0,
      status: 'error',
      summary: `rechazada · ${(rechazo[1] || 'JSON inválido').trim()}`,
      output: salida.trim(),
    };
  }

  const multi = cuerpo.match(CABECERA_MULTI);
  if (multi) {
    let salida = cuerpo.slice(multi[0].length);
    const corte = salida.lastIndexOf('\n[Aurora');
    if (corte >= 0) salida = salida.slice(0, corte);
    const err = /partial errors/i.test(multi[2] || '') || /\bERROR\b/.test(salida);
    return {
      tool: 'tools', args: {}, path: '', command: '', size: 0,
      status: err ? 'error' : 'success',
      summary: [`${multi[1]} tools`, notaReparo].filter(Boolean).join(' · '),
      output: salida.trim(),
    };
  }
  const m = cuerpo.match(CABECERA_RESULTADO);
  if (!m) return null;
  const flags = m[2].trim();
  let salida = cuerpo.slice(m[0].length);
  // La continuacion siempre va al final; se corta por la ultima aparicion para
  // no truncar una salida que legitimamente contenga "[Aurora".
  const corte = salida.lastIndexOf('\n[Aurora');
  if (corte >= 0) salida = salida.slice(0, corte);
  return {
    tool: m[1], args: {}, path: '', command: '', size: 0,
    status: /\bERROR\b/.test(flags) ? 'error' : 'success',
    summary: [flags, notaReparo].filter(Boolean).join(' · '),
    output: salida.trim(),
  };
}

function extension(path = '') {
  const name = path.split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : 'file';
}

export function emitirToolVisual(detail) {
  const visual = { id: detail.id || `tool-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ts: Date.now(), ...detail };
  window.dispatchEvent(new CustomEvent('aurora:tool-visual', { detail: visual }));
  return visual;
}

export function abrirArtefacto(artifact) {
  if (!artifact?.path) return;
  const detail = { ...artifact, type: artifact.type || extension(artifact.path) };
  window.dispatchEvent(new CustomEvent('aurora:artifact-open', { detail }));
  document.dispatchEvent(new CustomEvent('aiChat:canvas', { detail: { path: detail.path, lang: detail.type, tab: detail.type === 'html' ? 'preview' : 'codigo' } }));
}

// Antes esta tarjeta usaba bg-black/25, text-white/NN, border-white/NN —
// colores fijos sin relación con el tema de Aurora. Con el fondo del
// .message padre ya no casi-transparente (--aurora-field ajustado al sacar
// el blur), esos negros/blancos fijos quedaban flotando encima como un
// recuadro blanquecino en vez de fundirse con el resto de la UI. Reemplazado
// por los mismos tokens --aurora-* que usa cualquier otra superficie.
export function ToolVisualCard({ visual, compact = false }) {
  if (!visual) return null;
  const path = visual.path || visual.args?.path || '';
  const command = visual.command || visual.args?.command || visual.args?.cmd || '';
  const artifact = visual.artifact || ((visual.status === 'success' && path && ['write', 'edit'].includes(visual.tool)) ? { path, type: extension(path) } : null);
  const args = visual.args && Object.keys(visual.args || {}).length
    ? visual.args
    : path || command
      ? { ...(path ? { path } : {}), ...(command ? { command } : {}) }
      : {};
  return html`<${PiToolExecution}
    name=${visual.tool || 'tool'}
    args=${args}
    summary=${visual.summary || ''}
    output=${compact ? '' : (visual.output || '')}
    status=${visual.status || 'preparing'}
    artifact=${artifact}
    onArtifactOpen=${abrirArtefacto}
  />`;
}

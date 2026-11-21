import { getJSON, putJSON } from '../../../components/shared/api.js';
import { onEvento } from '../../../components/shared/eventos-ws.js';
import { signal } from '../../../store.js';
import { copiarTexto, leerTexto } from '../../../components/shared/clipboard.js';
// Mismo query string que components/scratchpad/index.js -- una URL de
// modulo distinta (con o sin "?v=v4") es una instancia de modulo distinta
// para el navegador, con su propio Map de liveBlockText separado. Tiene
// que ser exactamente la misma URL para que ambos compartan el mismo cache.
import { invalidateLiveBlockText } from './list-keys.js?v=v4';

const STORAGE_PATH = '/db/scratchpad/doc';
const DOC_VERSION = 1;
const AUTOSAVE_MS = 1500;

export const NOTAS_ROOT = 'scratchpad';
export const doc = signal(defaultDoc());
export const DEFAULT_DOC = defaultDoc;

let _timer = null;
let _saveStatus = 'idle';
let _loaded = false;
let _saveQueue = Promise.resolve();
const _listeners = new Set();

const UNDO_LIMIT = 100;
const UNDO_STORAGE_PATH = '/db/ajustes/scratchpad_undo';
const REDO_STORAGE_PATH = '/db/ajustes/scratchpad_redo';
let _undoStack = [];
let _redoStack = [];
// Snapshot tomado al inicio de una rafaga de tipeo; se empuja al historial
// cuando la rafaga termina (idle). Asi Ctrl+Z retrocede por acciones de
// escritura (una palabra/frase), no revienta el bloque entero.
let _pendingText = null;
let _pendingTextTimer = null;
let _burstEdits = 0;
const TEXT_BURST_MS = 450;
// Máximo de teclas por ráfaga de undo: pasado ese punto (o en un límite de
// palabra) se corta la ráfaga aunque el usuario no haya dejado de tipear.
const BURST_EDIT_LIMIT = 12;

async function loadUndoStack() {
  try {
    const [undoData, redoData] = await Promise.all([
      getJSON(UNDO_STORAGE_PATH).catch(() => null),
      getJSON(REDO_STORAGE_PATH).catch(() => null),
    ]);
    const decode = (data) => {
      const raw = data?.valor ?? data?.value ?? null;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed.filter(e => e && (e.type === 'page' || e.type === 'doc')).slice(-UNDO_LIMIT) : [];
    };
    _undoStack = decode(undoData);
    _redoStack = decode(redoData);
  } catch {}
}

function persistUndoStack() {
  putJSON(UNDO_STORAGE_PATH, { valor: JSON.stringify(_undoStack) }).catch(() => {});
  putJSON(REDO_STORAGE_PATH, { valor: JSON.stringify(_redoStack) }).catch(() => {});
}

function snapshotForEntry(entry) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  if (entry?.type === 'page') {
    const page = safe.pages.find(p => p.id === entry.pageId);
    return page ? { type: 'page', pageId: entry.pageId, blocks: clone(page.blocks) } : null;
  }
  return { type: 'doc', doc: clone(safe) };
}

function applyHistoryEntry(entry) {
  if (!entry) return getScratchpadDoc();
  // Restaura block.text directo desde un snapshot viejo, sin pasar por
  // commitEditable/handleTextInput -- si no se invalida ahi, el cache de
  // "ultimo texto tecleado" (ver list-keys.js) queda mas nuevo que lo que
  // el undo/redo acaba de restaurar y el proximo edit compara contra la
  // base equivocada.
  invalidateLiveBlockText();
  if (entry.type === 'page') {
    const safe = normalizeDoc(doc.value) || defaultDoc();
    const pages = safe.pages.map(p => p.id === entry.pageId ? { ...p, blocks: clone(entry.blocks), updatedAt: now() } : p);
    const active = pages.find(p => p.id === safe.activePageId) || pages[0];
    return commitDoc({ ...safe, pages, page: pageMeta(active), blocks: active.blocks });
  }
  return commitDoc(clone(entry.doc));
}

// _undoStack solo en memoria se perdia en cada reload (necesario tras cada
// cambio de codigo, o sea todo el tiempo en esta sesion) -- el boton se
// desactivaba correctamente (nada que deshacer EN ESA carga), pero para el
// usuario se sentia como "no funciona". Persistido en DB, sobrevive reload.
//
// pushUndo(pageId): guarda SOLO los bloques de esa pagina -- expandir o
// borrar un bloque son acciones de UNA pagina, deshacerlas no debe poder
// tocar el resto de las notas pase lo que pase. pushUndoDoc(): para las
// pocas acciones que de verdad reemplazan el doc entero (limpiar, pegar).
function pushUndo(pageId) {
  flushPendingText();
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const page = safe.pages.find(p => p.id === pageId);
  if (!page) return;
  _undoStack.push({ type: 'page', pageId, blocks: clone(page.blocks) });
  if (_undoStack.length > UNDO_LIMIT) _undoStack.shift();
  _redoStack = [];
  persistUndoStack();
}

function pushUndoDoc() {
  flushPendingText();
  _undoStack.push({ type: 'doc', doc: clone(doc.value) });
  if (_undoStack.length > UNDO_LIMIT) _undoStack.shift();
  _redoStack = [];
  persistUndoStack();
}

export function checkpointScratchpadUndo(pageId = null) {
  flushPendingText();
  const safe = normalizeDoc(doc.value) || defaultDoc();
  pushUndo(pageId || safe.activePageId);
}

// Llamar ANTES de aplicar un cambio de texto de un bloque. `incomingText` es
// el texto que está por escribirse: si termina en un límite de palabra se
// cierra la ráfaga de undo actual, así Ctrl+Z deshace la última palabra y no
// todo el bloque.
export function checkpointScratchpadText(pageId = null, incomingText = null, blockId = null) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const pid = pageId || safe.activePageId;
  // La rafaga se indexa por pagina Y bloque: si no, escribir en el bloque A y
  // seguir en el B comparte snapshot, y un solo Ctrl+Z revierte los dos.
  const key = `${pid}::${blockId || ''}`;
  const s = incomingText == null ? null : String(incomingText);
  const snapshot = () => {
    const page = safe.pages.find(p => p.id === pid);
    if (!page) return false;
    const block = blockId ? page.blocks.find(b => b.id === blockId) : null;
    _pendingText = { pageId: pid, key, blocks: clone(page.blocks), lastLen: block?.text?.length ?? null, dir: 0 };
    _burstEdits = 0;
    return true;
  };
  if (!_pendingText || _pendingText.key !== key) {
    flushPendingText();
    if (!snapshot()) return;
  } else {
    // Borrar despues de haber estado escribiendo (o al reves) es una accion
    // distinta a seguir en la misma direccion -- sin esto, corregir un typo
    // con Backspace se pegaba a la rafaga de tipeo anterior, y un solo
    // Ctrl+Z deshacia la correccion Y el texto de antes que ya estaba bien.
    const delta = s != null && _pendingText.lastLen != null ? s.length - _pendingText.lastLen : 0;
    const dirChanged = delta !== 0 && _pendingText.dir !== 0 && Math.sign(delta) !== _pendingText.dir;
    if (dirChanged) {
      flushPendingText();
      snapshot();
    } else {
      if (delta !== 0 && _pendingText.dir === 0) _pendingText.dir = Math.sign(delta);
      _burstEdits += 1;
      const wordBoundary = s != null && /[\s.,;:!?)\]}"'\n]$/.test(s);
      if ((wordBoundary && _burstEdits >= 2) || _burstEdits >= BURST_EDIT_LIMIT) {
        flushPendingText();
        snapshot();
      }
    }
  }
  if (_pendingText && s != null) _pendingText.lastLen = s.length;
  if (_pendingTextTimer) clearTimeout(_pendingTextTimer);
  _pendingTextTimer = setTimeout(flushPendingText, TEXT_BURST_MS);
}

function flushPendingText() {
  if (_pendingTextTimer) { clearTimeout(_pendingTextTimer); _pendingTextTimer = null; }
  const entry = _pendingText;
  _burstEdits = 0;
  if (!entry) return;
  _pendingText = null;
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const page = safe.pages.find(p => p.id === entry.pageId);
  if (page && JSON.stringify(page.blocks) === JSON.stringify(entry.blocks)) return;
  _undoStack.push({ type: 'page', pageId: entry.pageId, blocks: entry.blocks });
  if (_undoStack.length > UNDO_LIMIT) _undoStack.shift();
  _redoStack = [];
  // Sin persistir: las rafagas de tipeo son historial de sesion. El undo
  // estructural (pushUndo/pushUndoDoc) si se persiste y sobrevive al reload.
}

export function hayDeshacer() {
  return _undoStack.length > 0 || _pendingText != null;
}

export function hayRehacer() {
  return _redoStack.length > 0;
}

export function deshacer() {
  flushPendingText();
  const prev = _undoStack.pop();
  if (!prev) return getScratchpadDoc();
  const current = snapshotForEntry(prev);
  if (current) {
    _redoStack.push(current);
    if (_redoStack.length > UNDO_LIMIT) _redoStack.shift();
  }
  const next = applyHistoryEntry(prev);
  persistUndoStack();
  return next;
}

export function rehacer() {
  flushPendingText();
  const nextEntry = _redoStack.pop();
  if (!nextEntry) return getScratchpadDoc();
  const current = snapshotForEntry(nextEntry);
  if (current) {
    _undoStack.push(current);
    if (_undoStack.length > UNDO_LIMIT) _undoStack.shift();
  }
  const next = applyHistoryEntry(nextEntry);
  persistUndoStack();
  return next;
}

export function idGen() {
  return Math.random().toString(36).slice(2, 9);
}

function uid(prefix = 'sp') {
  const rand = globalThis.crypto?.randomUUID?.() ?? `${idGen()}${idGen()}`;
  return `${prefix}_${String(rand).replace(/-/g, '').slice(0, 12)}`;
}

function now() {
  return Date.now();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function isPlain(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Una pizarra es texto plano deliberadamente: conserva el documento pequeño,
// exportable y compatible con la sincronización actual. Cada celda es un
// carácter reemplazable; no hay canvas binario ni efectos de renderizado.
function drawingGrid(rows = 16, columns = 36) {
  return Array.from({ length: rows }, () => '.'.repeat(columns)).join('\n');
}

function createBaseBlock(type = 'paragraph', patch = {}) {
  // `label` es el titulo corto de interfaz: no reemplaza el texto ni el
  // `title` propio de Bookmark (que es el titulo del enlace).
  const base = { id: uid('block'), type, text: '', label: '', createdAt: now(), updatedAt: now() };

  if (type === 'todo') {
    base.checked = false;
    base.checkedItems = [];
    base.todoNotes = [];
  }
  if (type === 'toggle') {
    base.open = true;
    base.childrenText = '';
  }
  if (type === 'code') {
    base.lang = 'text';
    base.codeRevision = 0;
    base.timeoutSec = 30;
    base.execution = null;
    base.executionHistory = [];
  }
  if (type === 'callout') base.tone = 'info';
  if (type === 'image') {
    base.url = '';
    base.caption = '';
    base.alt = '';
  }
  if (type === 'bookmark') {
    base.url = '';
    base.title = '';
    base.description = '';
  }
  if (type === 'mini_table') {
    base.columns = ['Name', 'Status', 'Tag', 'Created'];
    base.rows = [
      { id: uid('row'), cells: ['First note', 'Draft', 'General', new Date().toLocaleDateString()] },
    ];
  }
  if (type === 'mini_kanban') {
    base.columns = [
      { id: uid('col'), title: 'Inbox', cards: [{ id: uid('card'), text: 'Capture idea' }] },
      { id: uid('col'), title: 'Doing', cards: [] },
      { id: uid('col'), title: 'Done', cards: [] },
    ];
  }
  // Task 15: campo de formulario -- la nota se vuelve formulario apilando
  // varios de estos. `label` es la etiqueta del campo; `text` guarda el valor.
  if (type === 'form_field') {
    base.fieldType = 'text';   // text | textarea | number | date | check | select
    base.options = [];         // solo para select
    base.required = false;
  }
  if (type === 'drawing') {
    base.text = drawingGrid();
    base.drawingRows = 16;
    base.drawingColumns = 36;
  }

  return { ...base, ...patch, updatedAt: now() };
}

function defaultPage(patch = {}) {
  return {
    id: uid('page'),
    title: 'Principal',
    icon: '',
    description: '',
    cover: 'study',
    stopOnError: false,
    createdAt: now(),
    updatedAt: now(),
    ...patch,
  };
}

function defaultDoc() {
  const page = { ...defaultPage(), blocks: [createBaseBlock('paragraph')] };
  return {
    version: DOC_VERSION,
    storageRevision: 0,
    activePageId: page.id,
    pages: [page],
    page: pageMeta(page),
    blocks: page.blocks,
    quickAccessOrder: [],
  };
}

function pageMeta(page) {
  const { blocks, ...meta } = page;
  return meta;
}

// normalizeDoc corre normalizeBlock sobre TODOS los bloques de TODAS las
// paginas en cada commitDoc (cada tecla que tipeas en un bloque dispara un
// commit) -- sin este atajo, tipear en una nota reconstruye con spreads
// cada bloque de cada nota que tengas, aunque no cambiaron. NV_KEY marca
// "ya tiene la forma normalizada para este tipo" asi el 99% de los bloques
// (los que no tocaste) se saltean con un solo chequeo de propiedad.
// Symbol a proposito, no string: JSON.stringify lo ignora, asi nunca se
// filtra al archivo guardado ni sobrevive un load/import (un bloque leido
// del disco siempre pasa por la normalizacion real al menos una vez).
const NV_KEY = Symbol('normalizedShape');

function normalizeBlock(block) {
  if (block && block[NV_KEY] === block.type) return block;
  const next = { ...createBaseBlock(block?.type || 'paragraph'), ...(block || {}) };
  next.id ||= uid('block');
  next.type ||= 'paragraph';
  next.text ??= '';
  next.label = typeof next.label === 'string' ? next.label : '';
  next.createdAt ||= now();
  next.updatedAt ||= now();

  if (next.type === 'todo') {
    next.checked = !!next.checked;
    next.checkedItems = Array.isArray(next.checkedItems) ? next.checkedItems.map(Boolean) : [];
    next.todoNotes = Array.isArray(next.todoNotes) ? next.todoNotes.map(note => typeof note === 'string' ? note : '') : [];
  }
  if (next.type === 'toggle') {
    next.open = next.open !== false;
    next.childrenText ??= '';
  }
  if (next.type === 'code') {
    next.lang ||= 'text';
    next.codeRevision = Number.isFinite(Number(next.codeRevision)) ? Number(next.codeRevision) : 0;
    next.timeoutSec = Math.max(1, Math.min(300, Math.round(Number(next.timeoutSec) || 30)));
    const normalizeExecution = (execution) => isPlain(execution) ? {
      ok: !!execution.ok,
      output: String(execution.output || ''),
      stdout: String(execution.stdout || ''),
      stderr: String(execution.stderr || ''),
      error: String(execution.error || ''),
      code: Number.isInteger(execution.code) ? execution.code : null,
      durationMs: Math.max(0, Number(execution.durationMs) || 0),
      ranAt: Math.max(0, Number(execution.ranAt) || 0),
      count: Math.max(0, Number(execution.count) || 0),
      sourceRevision: Math.max(0, Number(execution.sourceRevision) || 0),
      runtimeLang: String(execution.runtimeLang || ''),
      timeoutSec: execution.timeoutSec == null ? null : Math.max(1, Math.min(300, Math.round(Number(execution.timeoutSec) || 30))),
      truncated: !!execution.truncated,
      cancelled: !!execution.cancelled,
      timedOut: !!execution.timedOut,
    } : null;
    next.execution = normalizeExecution(next.execution);
    next.executionHistory = (Array.isArray(next.executionHistory) ? next.executionHistory : [])
      .map(normalizeExecution)
      .filter(Boolean)
      .slice(-8);
  }
  if (next.type === 'callout') next.tone ||= 'info';

  if (next.type === 'image') {
    next.url ||= '';
    next.caption ||= '';
    next.alt ||= '';
  }

  if (next.type === 'bookmark') {
    next.url ||= '';
    next.title ||= '';
    next.description ||= '';
  }

  if (next.type === 'form_field') {
    const kinds = ['text', 'textarea', 'number', 'date', 'check', 'select'];
    next.fieldType = kinds.includes(next.fieldType) ? next.fieldType : 'text';
    next.options = Array.isArray(next.options) ? next.options.map(o => String(o)) : [];
    next.required = !!next.required;
  }

  if (next.type === 'drawing') {
    next.drawingRows = Math.max(4, Math.min(80, Number(next.drawingRows) || 16));
    next.drawingColumns = Math.max(8, Math.min(160, Number(next.drawingColumns) || 36));
    if (!String(next.text || '').trim()) next.text = drawingGrid(next.drawingRows, next.drawingColumns);
  }

  if (next.type === 'mini_table') {
    next.columns = Array.isArray(next.columns) && next.columns.length ? next.columns : ['Name', 'Status', 'Tag', 'Created'];
    next.rows = Array.isArray(next.rows) ? next.rows.map(row => ({
      id: row.id || uid('row'),
      cells: Array.isArray(row.cells) ? row.cells : [],
    })) : [];
  }

  if (next.type === 'mini_kanban') {
    next.columns = Array.isArray(next.columns) && next.columns.length
      ? next.columns.map(col => ({
          id: col.id || uid('col'),
          title: col.title || 'Column',
          cards: Array.isArray(col.cards)
            ? col.cards.map(card => ({ id: card.id || uid('card'), text: card.text || '' }))
            : [],
        }))
      : createBaseBlock('mini_kanban').columns;
  }

  next[NV_KEY] = next.type;
  return next;
}

function normalizeDoc(raw) {
  if (!isPlain(raw)) return null;

  const fallback = defaultDoc();
  const fallbackPage = fallback.page;
  // chatId NUNCA se hereda del legacy page -- si se dejara en el spread de
  // abajo, la PRIMERA pagina que alguna vez tuvo un chat vinculado quedaria
  // como default para TODAS las paginas que todavia no tienen chatId propio
  // (bug real encontrado: las 11 notas del usuario compartian el mismo
  // chatId de una sola charla vieja, ninguna corria su propia conversacion).
  const { chatId: _legacyChatId, ...legacyPageSinChat } = { ...fallbackPage, ...(raw.page || {}) };
  const legacyPage = {
    ...legacyPageSinChat,
    id: raw.page?.id || raw.activePageId || fallbackPage.id,
    updatedAt: raw.page?.updatedAt || now(),
  };
  if (legacyPage.icon === 'SP') legacyPage.icon = '';

  const pages = Array.isArray(raw.pages) && raw.pages.length
    ? raw.pages.map(page => {
        const merged = {
          ...legacyPage,
          ...page,
          id: page.id || uid('page'),
          blocks: Array.isArray(page.blocks) && page.blocks.length
            ? page.blocks.map(normalizeBlock)
            : [createBaseBlock('paragraph')],
        };
        if (merged.icon === 'SP') merged.icon = '';
        return merged;
      })
    : [{
        ...legacyPage,
        blocks: Array.isArray(raw.blocks) && raw.blocks.length
          ? raw.blocks.map(normalizeBlock)
          : [createBaseBlock('paragraph')],
      }];

  for (const page of pages) page.stopOnError = !!page.stopOnError;

  // Migracion unica: el bug de arriba (chatId heredado del legacy page) ya
  // habia quedado grabado en el doc guardado de paginas reales -- muchas
  // paginas distintas terminaron con el MISMO chatId de una sola charla
  // vieja. Si 2+ paginas comparten un chatId identico es indicador seguro
  // de esa corrupcion (un chat real de Aurora Chat nunca se linkea asi);
  // se limpia para que cada nota vuelva a poder crear su propio chat.
  const chatIdCounts = new Map();
  for (const p of pages) { if (p.chatId != null) chatIdCounts.set(p.chatId, (chatIdCounts.get(p.chatId) || 0) + 1); }
  for (const p of pages) { if (p.chatId != null && chatIdCounts.get(p.chatId) > 1) delete p.chatId; }

  const activePageId = raw.activePageId && pages.some(page => page.id === raw.activePageId)
    ? raw.activePageId
    : pages[0].id;

  const active = pages.find(page => page.id === activePageId) || pages[0];

  const quickAccessOrder = Array.isArray(raw.quickAccessOrder)
    ? raw.quickAccessOrder.filter(id => typeof id === 'string')
    : [];

  return {
    version: DOC_VERSION,
    storageRevision: Number.isInteger(raw.storageRevision) ? raw.storageRevision : 0,
    activePageId,
    pages,
    page: pageMeta(active),
    blocks: active.blocks,
    quickAccessOrder,
  };
}

// Todos los callers pasan doc.value, que SIEMPRE es la salida de un
// normalizeDoc() previo (unico lugar que escribe doc.value: commitDoc) --
// renormalizar ahi es un pase completo por todas las paginas/bloques
// tirado a la basura en cada tecla. Se confia en esa invariante y se
// saltea; commitDoc() sigue siendo el unico normalize real, mas abajo.
// pageId null/omitido = la pagina activa global (comportamiento de siempre).
// Con pageId explicito, muta esa pagina puntual sin tocar activePageId ni
// depender de cual sea -- lo que permite que un panel de split escriba en
// una nota distinta a la que tiene el panel principal, sobre el mismo doc.
function withPage(rawDoc, pageId, updater) {
  const safe = rawDoc || defaultDoc();
  // pageId puede venir de un id guardado (ej. la nota que mira un panel del
  // split) que ya no exista mas (la nota se borro desde otro panel). Sin
  // este chequeo, targetId quedaba en ese id fantasma y el .map de abajo no
  // encontraba ninguna coincidencia -- el cambio se perdia en silencio, sin
  // error, sin tocar ninguna nota real.
  const targetId = (pageId && safe.pages.some(page => page.id === pageId)) ? pageId : safe.activePageId;
  const pages = safe.pages.map(page => page.id === targetId ? updater(page) : page);
  const active = pages.find(page => page.id === safe.activePageId) || pages[0];
  return { ...safe, pages, page: pageMeta(active), blocks: active.blocks };
}
function withActivePage(rawDoc, updater) {
  return withPage(rawDoc, null, updater);
}

const MD_TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;

function isMdBlockStart(line, nextLine) {
  if (!line.trim()) return true;
  if (/^```/.test(line)) return true;
  if (/^(#{1,3})\s+/.test(line)) return true;
  if (/^[-*]\s+\[( |x|X)\]\s+/.test(line)) return true;
  if (/^[-*]\s+/.test(line)) return true;
  if (/^>\s?/.test(line)) return true;
  if (/^!\[.*?\]\(.*?\)/.test(line)) return true;
  if (/^\[.*?\]\(.*?\)$/.test(line)) return true;
  if (/^---+$/.test(line)) return true;
  if (line.includes('|') && nextLine != null && MD_TABLE_SEP_RE.test(nextLine)) return true;
  return false;
}

function splitTableRow(line) {
  return line.split('|').map(c => c.trim()).filter((_, idx, arr) => !(idx === 0 && arr[0] === '') && !(idx === arr.length - 1 && arr[arr.length - 1] === ''));
}

// Lineas consecutivas del MISMO tipo (sin linea en blanco entre medio, es
// decir shift+enter) se agrupan en UN bloque multi-linea -- asi es como ya
// funcionan bullet/todo/quote en blockToMarkdown (una linea = un item). Un
// parrafo plano tambien junta sus lineas asi, cortando solo en linea en
// blanco o si la siguiente linea arranca OTRO tipo de bloque. Sin esto,
// cada Enter (aunque sea texto corrido, o una tabla) se convertia en su
// propio bloque -- una tabla de 10 filas terminaba en 10 parrafos sueltos.
function importMarkdown(text = '') {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].replace(/\s+$/g, '');

    const codeStart = line.match(/^```(\w+)?/);
    if (codeStart) {
      const lang = codeStart[1] || 'text';
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) { codeLines.push(lines[i]); i++; }
      if (i < lines.length) i++;
      blocks.push(createBaseBlock('code', { text: codeLines.join('\n'), lang }));
      continue;
    }

    if (!line.trim()) { i++; continue; }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      blocks.push(createBaseBlock(`heading_${heading[1].length}`, { text: heading[2] }));
      i++;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && MD_TABLE_SEP_RE.test(lines[i + 1])) {
      const columns = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push({ id: uid('row'), cells: splitTableRow(lines[i]) });
        i++;
      }
      blocks.push(createBaseBlock('mini_table', { columns, rows }));
      continue;
    }

    const todoRe = /^[-*]\s+\[( |x|X)\]\s+(.+)$/;
    if (todoRe.test(line)) {
      const texts = [];
      const checkedItems = [];
      while (i < lines.length) {
        const m = lines[i].replace(/\s+$/g, '').match(todoRe);
        if (!m) break;
        texts.push(m[2]);
        checkedItems.push(m[1].toLowerCase() === 'x');
        i++;
      }
      blocks.push(createBaseBlock('todo', { text: texts.join('\n'), checked: checkedItems.every(Boolean), checkedItems }));
      continue;
    }

    const bulletRe = /^[-*]\s+(.+)$/;
    if (bulletRe.test(line)) {
      const texts = [];
      while (i < lines.length) {
        const m = lines[i].replace(/\s+$/g, '').match(bulletRe);
        if (!m) break;
        texts.push(m[1]);
        i++;
      }
      blocks.push(createBaseBlock('bullet', { text: texts.join('\n') }));
      continue;
    }

    const quoteRe = /^>\s?(.+)$/;
    if (quoteRe.test(line)) {
      const texts = [];
      while (i < lines.length) {
        const m = lines[i].replace(/\s+$/g, '').match(quoteRe);
        if (!m) break;
        texts.push(m[1]);
        i++;
      }
      blocks.push(createBaseBlock('quote', { text: texts.join('\n') }));
      continue;
    }

    const image = line.match(/^!\[(.*?)\]\((.*?)\)(?:\s+(.+))?$/);
    if (image) {
      blocks.push(createBaseBlock('image', { alt: image[1] || '', url: image[2] || '', caption: image[3] || '' }));
      i++;
      continue;
    }

    const link = line.match(/^\[(.*?)\]\((.*?)\)$/);
    if (link) {
      blocks.push(createBaseBlock('bookmark', { title: link[1] || '', url: link[2] || '' }));
      i++;
      continue;
    }

    if (/^---+$/.test(line)) {
      blocks.push(createBaseBlock('divider'));
      i++;
      continue;
    }

    const paragraphLines = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i].replace(/\s+$/g, '');
      if (isMdBlockStart(next, lines[i + 1])) break;
      paragraphLines.push(next);
      i++;
    }
    blocks.push(createBaseBlock('paragraph', { text: paragraphLines.join('\n') }));
  }

  const base = defaultDoc();
  const importedBlocks = blocks.length ? blocks : [createBaseBlock('paragraph')];
  const importedPage = {
    ...base.pages[0],
    blocks: importedBlocks,
    updatedAt: now(),
  };
  return {
    ...base,
    activePageId: importedPage.id,
    pages: [importedPage],
    page: pageMeta(importedPage),
    blocks: importedBlocks,
  };
}

// Prefijo md de UNA fila segun el tipo de bloque (misma regla que
// blockToMarkdown, pero por indice) -- lo usa la copia nativa/menu desde el
// numeral del gutter para no perder el "- [x] " / "- " / "> " al copiar.
export function blockLinePrefix(block, index) {
  if (block.type === 'todo') {
    const checked = block.checkedItems?.[index] ?? block.checked;
    return `- [${checked ? 'x' : ' '}] `;
  }
  if (block.type === 'bullet') return '- ';
  if (block.type === 'quote') return '> ';
  return '';
}

export function blockToMarkdown(block) {
  const text = String(block.text || '');

  if (block.type === 'heading_1') return `# ${text}`;
  if (block.type === 'heading_2') return `## ${text}`;
  if (block.type === 'heading_3') return `### ${text}`;
  // U+2028 marca un salto de linea DENTRO de un item de lista (shift+enter,
  // ver LIST_SOFT_BREAK en scratchpad/index.js) -- markdown no tiene forma
  // limpia de representar eso sin romper el parseo de "un item = una linea"
  // al releer, asi que se aplana a espacio solo en el export.
  if (block.type === 'bullet') return text.split('\n').filter(Boolean).map(line => `- ${line.replace(/\u2028/g, ' ')}`).join('\n');
  if (block.type === 'todo') {
    const lines = text.split('\n').filter(line => line.length);
    if (!lines.length) return `- [${block.checked ? 'x' : ' '}]`;
    return lines.map((line, i) => `- [${block.checkedItems?.[i] ?? block.checked ? 'x' : ' '}] ${line.replace(/\u2028/g, ' ')}`).join('\n');
  }
  if (block.type === 'quote') return text.split('\n').map(line => `> ${line}`).join('\n');
  if (block.type === 'code') return `\`\`\`${block.lang || 'text'}\n${text}\n\`\`\``;
  if (block.type === 'drawing') return `\`\`\`text\n${text}\n\`\`\``;
  if (block.type === 'image') return `![${block.alt || block.caption || ''}](${block.url || ''})${block.caption ? ` ${block.caption}` : ''}`;
  if (block.type === 'bookmark') return `[${block.title || block.url || 'Bookmark'}](${block.url || ''})${block.description ? `\n${block.description}` : ''}`;
  if (block.type === 'toggle') return `<details${block.open === false ? '' : ' open'}>\n<summary>${text || 'Toggle'}</summary>\n\n${block.childrenText || ''}\n</details>`;
  if (block.type === 'callout') return `> [!${String(block.tone || 'info').toUpperCase()}]\n> ${text}`;
  if (block.type === 'divider') return '---';

  if (block.type === 'form_field') {
    const etiqueta = (block.label || 'Campo').trim();
    const valor = block.fieldType === 'check' ? (text === 'true' ? '☑' : '☐') : (text || '—');
    return `**${etiqueta}${block.required ? ' *' : ''}:** ${valor}`;
  }

  if (block.type === 'mini_table') {
    const cols = Array.isArray(block.columns) && block.columns.length ? block.columns : ['Name', 'Status'];
    const rows = Array.isArray(block.rows) ? block.rows : [];
    return [
      `| ${cols.join(' | ')} |`,
      `| ${cols.map(() => '---').join(' | ')} |`,
      ...rows.map(row => `| ${cols.map((_, i) => row.cells?.[i] || '').join(' | ')} |`),
    ].join('\n');
  }

  if (block.type === 'mini_kanban') {
    // Exportado como tabla markdown (columna = columna del tablero, fila =
    // Nesima tarjeta de cada columna) en vez de headings+lista -- asi el
    // lector, que ya sabe pintar tablas de verdad con scroll horizontal
    // (ver .markdown-table-wrap), muestra el tablero como tablero en vez de
    // aplanarlo a texto suelto sin relacion visual entre columnas.
    const columns = block.columns || [];
    if (!columns.length) return '';
    const cellText = (col, r) => (col.cards?.[r]?.text || '').trim() || ' ';
    const maxRows = Math.max(0, ...columns.map(col => (col.cards || []).length));
    const header = `| ${columns.map(col => col.title || 'Column').join(' | ')} |`;
    const sep = `| ${columns.map(() => '---').join(' | ')} |`;
    const rows = Array.from({ length: maxRows }, (_, r) => `| ${columns.map(col => cellText(col, r)).join(' | ')} |`);
    return [header, sep, ...rows].join('\n');
  }

  return text;
}

function parseStoredDoc(value) {
  if (!value) return null;
  try {
    if (typeof value === 'string') return normalizeDoc(JSON.parse(value));
    return normalizeDoc(value);
  } catch {
    return null;
  }
}

async function loadStoredDoc() {
  try {
    const data = await getJSON(STORAGE_PATH);
    if (!data?.doc) return null;
    const safe = parseStoredDoc(data.doc);
    if (safe) safe.storageRevision = Number.isInteger(data.revision) ? data.revision : 0;
    return safe;
  } catch {
    return null;
  }
}

// Cambios nativos (aurora_notes_*) escriben directamente en SQLite. Cuando
// este editor está ocioso recargamos la fuente de verdad al recibir el evento
// WS. Si hay un autosave local pendiente/saving NO se pisa memoria: la
// revisión optimista del backend hará fallar cualquier write obsoleto en vez
// de perder texto del usuario.
let _remoteRefreshQueue = Promise.resolve();

function scratchpadHasPendingLocalWrite() {
  return !!_timer || _saveStatus === 'pending' || _saveStatus === 'saving';
}

function queueScratchpadRemoteRefresh(datos = {}) {
  const incoming = Number(datos?.revision);
  const current = Number(doc.value?.storageRevision || 0);
  if (!_loaded || !Number.isInteger(incoming) || incoming <= current) return;
  if (scratchpadHasPendingLocalWrite()) return;

  _remoteRefreshQueue = _remoteRefreshQueue.catch(() => {}).then(async () => {
    const latestLocal = Number(doc.value?.storageRevision || 0);
    if (incoming <= latestLocal || scratchpadHasPendingLocalWrite()) return;
    const stored = await loadStoredDoc();
    if (!stored || Number(stored.storageRevision || 0) <= latestLocal) return;
    commitDoc(stored, { autosave: false });
    emitSaveStatus('ok');
  });
}

onEvento('scratchpad', queueScratchpadRemoteRefresh);

async function saveStoredDoc(input = doc.value) {
  const safe = normalizeDoc(input) || defaultDoc();
  const response = await putJSON(STORAGE_PATH, {
    doc: safe,
    base_revision: Number.isInteger(safe.storageRevision) ? safe.storageRevision : 0,
  });
  const revision = Number.isInteger(response?.revision) ? response.revision : safe.storageRevision;
  // Puede haber entrado otra tecla mientras el request estaba en vuelo. Solo
  // avanza la revision sobre el documento actual; nunca vuelve a colocar el
  // snapshot viejo y por tanto no pierde esa edicion mas reciente.
  if (doc.value) {
    doc.value = { ...doc.value, storageRevision: revision };
    syncLegacyScratchpadState(doc.value);
  }
  return { ...safe, storageRevision: revision };
}

function emitSaveStatus(status) {
  _saveStatus = status;
  for (const cb of _listeners) {
    try { cb(status); } catch {}
  }
}

function syncLegacyScratchpadState(safe) {
  try {
    const markdown = exportScratchpadMarkdown(safe);
    const actions = globalThis.ACTIONS || {};
    const legacyStore = globalThis.store;

    if (legacyStore?.dispatch) {
      if (actions.SET_SCRATCHPAD) {
        legacyStore.dispatch({ type: actions.SET_SCRATCHPAD, payload: markdown });
      }
      if (actions.SET_SCRATCHPAD_DOC) {
        legacyStore.dispatch({ type: actions.SET_SCRATCHPAD_DOC, payload: safe });
      }
    }
  } catch {}
}

function commitDoc(next, { autosave = true } = {}) {
  const safe = normalizeDoc(next) || defaultDoc();
  doc.value = safe;
  _loaded = true;
  syncLegacyScratchpadState(safe);
  if (autosave) scheduleAutoSave();
  return safe;
}

function scheduleAutoSave() {
  clearTimeout(_timer);
  emitSaveStatus('pending');
  _timer = setTimeout(() => {
    _timer = null;
    guardarAhora().catch(() => emitSaveStatus('error'));
  }, AUTOSAVE_MS);
}

function flushPendingSave() {
  if (!_timer) return;
  clearTimeout(_timer);
  _timer = null;
  guardarAhora().catch(() => emitSaveStatus('error'));
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingSave();
  });
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPendingSave);
  window.addEventListener('beforeunload', flushPendingSave);
}

async function persistDoc(input = doc.value) {
  const safe = normalizeDoc(input) || defaultDoc();
  const run = async () => {
    try {
      emitSaveStatus('saving');
      // Una escritura anterior en la cola pudo avanzar la revision. Se usa
      // esa revision actual sin cambiar el contenido del snapshot a guardar.
      safe.storageRevision = Number.isInteger(doc.value?.storageRevision)
        ? doc.value.storageRevision
        : safe.storageRevision;
      const stored = await saveStoredDoc(safe);
      emitSaveStatus('ok');
      return { safe: stored, path: 'sqlite:scratchpad' };
    } catch (error) {
      emitSaveStatus('error');
      throw error;
    }
  };
  _saveQueue = _saveQueue.catch(() => {}).then(run);
  return _saveQueue;
}

export function getSaveStatus() {
  return _saveStatus;
}

export function onSaveStatus(cb) {
  _listeners.add(cb);
  try { cb(_saveStatus); } catch {}
  return () => _listeners.delete(cb);
}

// Lectura reactiva de UNA pagina puntual por id -- lo usa el panel B del
// split, que no toca activePageId (esa sigue siendo del panel principal).
export function getScratchpadPage(pageId) {
  const safe = getScratchpadDoc();
  return safe.pages.find(page => page.id === pageId) || safe.pages[0];
}

export function getScratchpadDoc() {
  // doc.value ya viene normalizado (ver comentario en withActivePage) --
  // esto se llama en el doc.subscribe() de cada tecla tipeada, asi que
  // renormalizar ahi era un tercer pase completo por todo el workspace.
  return doc.value || defaultDoc();
}

export function isScratchpadOnline() {
  return _loaded;
}

export async function cargarDoc() {
  return ensureScratchpadDoc();
}

export async function guardarDoc(input = doc.value) {
  clearTimeout(_timer);
  const safe = commitDoc(input, { autosave: false });
  const result = await persistDoc(safe);
  return result.safe;
}

export function exportarPaginaMd(page) {
  const safePage = {
    ...defaultPage({ title: 'Nota' }),
    ...(page || {}),
    blocks: Array.isArray(page?.blocks) && page.blocks.length
      ? page.blocks.map(normalizeBlock)
      : [createBaseBlock('paragraph')],
  };
  // Bloques unidos con '\n\n' (no '\n') -- sin linea en blanco entre
  // bloques, el parser de lectura (renderMarkdownBody) no encuentra donde
  // termina una lista/tarea: su loop de lista sigue de largo tragandose
  // las lineas "- [ ] ..." del bloque TAREA siguiente como si fueran items
  // de la MISMA lista (nunca llegan a pasar por el chequeo de tarea), asi
  // que tanto la lista como las tareas de abajo perdian el formato.
  const lines = [`# ${safePage.title}`];
  for (const block of safePage.blocks) {
    lines.push(blockToMarkdown(block));
  }
  return lines.join('\n\n');
}

export function exportarPaginaJson(page) {
  const safePage = {
    ...defaultPage({ title: 'Nota' }),
    ...(page || {}),
    blocks: Array.isArray(page?.blocks) && page.blocks.length
      ? page.blocks.map(normalizeBlock)
      : [createBaseBlock('paragraph')],
  };
  return JSON.stringify({ format: 'aurora-scratchpad-page', version: 1, page: safePage }, null, 2);
}

export function importarPaginaJson(input) {
  let payload = input;
  if (typeof input === 'string') {
    try { payload = JSON.parse(input); } catch { throw new Error('JSON inválido'); }
  }
  const rawPage = payload?.format === 'aurora-scratchpad-page' ? payload.page : payload?.page;
  if (!isPlain(rawPage) || !Array.isArray(rawPage.blocks)) {
    throw new Error('No es una nota JSON de Aurora válida');
  }
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const page = {
    ...defaultPage({ title: String(rawPage.title || 'Nota importada') }),
    ...clone(rawPage),
    // Un JSON importado nunca pisa una nota existente por un id externo.
    id: uid('page'),
    blocks: rawPage.blocks.length ? rawPage.blocks.map(normalizeBlock) : [createBaseBlock('paragraph')],
    updatedAt: now(),
  };
  pushUndoDoc();
  return commitDoc({
    ...safe,
    activePageId: page.id,
    pages: [...safe.pages, page],
    page: pageMeta(page),
    blocks: page.blocks,
  });
}

// Importación explícita para integraciones (AI Chat, archivos o automatización).
// A diferencia de setContenido(), no reemplaza todo el workspace: siempre crea
// una página nueva y deja intacta la nota que el usuario estaba editando.
export function importarPaginaMarkdown(input, { title = '' } = {}) {
  const parsed = importMarkdown(String(input || ''));
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const blocks = Array.isArray(parsed.blocks) && parsed.blocks.length
    ? parsed.blocks.map(normalizeBlock)
    : [createBaseBlock('paragraph')];
  const firstHeading = blocks[0]?.type === 'heading_1' ? blocks.shift() : null;
  const pageTitle = String(title || firstHeading?.text || 'Nota importada').trim().slice(0, 200) || 'Nota importada';
  const page = {
    ...defaultPage({ title: pageTitle }),
    id: uid('page'),
    blocks: blocks.length ? blocks : [createBaseBlock('paragraph')],
    updatedAt: now(),
  };
  pushUndoDoc();
  return commitDoc({
    ...safe,
    activePageId: page.id,
    pages: [...safe.pages, page],
    page: pageMeta(page),
    blocks: page.blocks,
  });
}

// Integraciones externas (AI Chat, captura, etc.) pueden mandar Markdown a
// la pagina activa sin pasar por archivos. El Markdown se convierte a bloques
// nativos y el documento sigue teniendo a SQLite como fuente de verdad.
export async function appendScratchpadMarkdown(input, { pageId = null } = {}) {
  const text = String(input || '').trim();
  if (!text) return { ok: false, error: 'texto vacío', added: 0 };

  const safe = await ensureScratchpadDoc();
  const target = safe.pages.find(page => page.id === (pageId || safe.activePageId)) || safe.pages[0];
  if (!target) return { ok: false, error: 'Scratchpad sin página activa', added: 0 };

  const parsed = importMarkdown(text);
  const incoming = Array.isArray(parsed.blocks) && parsed.blocks.length
    ? parsed.blocks.map(normalizeBlock)
    : [createBaseBlock('paragraph', { text })];

  pushUndo(target.id);
  const next = commitDoc(withPage(doc.value, target.id, page => ({
    ...page,
    blocks: [...(page.blocks || []), ...incoming],
    updatedAt: now(),
  })));
  const updated = next.pages.find(page => page.id === target.id) || target;
  return {
    ok: true,
    pageId: target.id,
    pageTitle: updated.title || 'Scratchpad',
    added: incoming.length,
    blockCount: updated.blocks?.length || 0,
  };
}

export function exportScratchpadMarkdown(input = doc.value) {
  const safe = normalizeDoc(input) || defaultDoc();
  const title = safe.page?.title ? `# ${safe.page.title}\n\n` : '';
  const description = safe.page?.description ? `${safe.page.description}\n\n` : '';
  const body = (safe.blocks || [])
    .map(blockToMarkdown)
    .filter(part => String(part || '').trim().length)
    .join('\n\n');
  return `${title}${description}${body}`.trim() + '\n';
}

export function contarStats(page) {
  const blocks = Array.isArray(page?.blocks) ? page.blocks : [];
  const bloques = blocks.filter(block => block.type !== 'divider').length;
  const text = blocks.map(block => block.text || '').join(' ');
  const palabras = text.trim() ? text.trim().split(/\s+/).length : 0;
  const tokens = Math.ceil(text.length / 4);
  return { bloques, palabras, tokens };
}

export function descargarMd(page) {
  const content = exportarPaginaMd(page);
  const blob = new Blob([content], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${String(page?.title || 'nota').replace(/\s+/g, '-').toLowerCase()}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function descargarBloqueMd(block) {
  const content = blockToMarkdown(block);
  const blob = new Blob([content], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const slug = String(block?.text || block?.type || 'bloque').trim().slice(0, 40).replace(/\s+/g, '-').toLowerCase() || 'bloque';
  a.download = `${slug}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export async function ensureScratchpadDoc() {
  if (_loaded) return getScratchpadDoc();

  const [localDoc] = await Promise.all([loadStoredDoc(), loadUndoStack()]);

  if (localDoc) {
    _loaded = true;
    return commitDoc(localDoc, { autosave: false });
  }

  // Ni local ni remoto respondieron todavia -- mostrar el doc vacio para no
  // colgar la UI, pero SIN marcar _loaded. No usar commitDoc() aca porque
  // commitDoc() marca _loaded=true; una falla transitoria al arrancar dejaria
  // la sesion pegada al doc vacio aunque el real siga perfecto en la DB.
  const fallback = defaultDoc();
  doc.value = fallback;
  syncLegacyScratchpadState(fallback);
  return fallback;
}

export async function guardarAhora() {
  clearTimeout(_timer);
  _timer = null;
  const safe = commitDoc(doc.value, { autosave: false });
  const result = await persistDoc(safe);
  return result.path;
}

// Vaciar / Pegar / Copiar del cabezal operan SOLO sobre la nota abierta.
// Antes reemplazaban el doc entero (commitDoc(defaultDoc()) / commitDoc(imported)),
// lo que borraba TODAS las notas -- un botón "Limpiar" no puede hacer eso.
function activePageOf(rawDoc) {
  const safe = normalizeDoc(rawDoc) || defaultDoc();
  return safe.pages.find(page => page.id === safe.activePageId) || safe.pages[0];
}

export function limpiar(pageId = null) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const targetId = pageId || safe.activePageId;
  pushUndo(targetId);
  return commitDoc(withPage(doc.value, targetId, page => ({
    ...page,
    blocks: [createBaseBlock('paragraph')],
    updatedAt: now(),
  })));
}

export async function copiar(pageId = null) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const page = pageId ? safe.pages.find(p => p.id === pageId) : activePageOf(doc.value);
  const markdown = exportarPaginaMd(page);
  await copiarTexto(markdown);
  return markdown;
}

export async function pegarDesdePortapapeles(pageId = null) {
  const text = await leerTexto();
  if (!text) return getScratchpadDoc();
  const parsed = importMarkdown(text);
  const blocks = Array.isArray(parsed.blocks) && parsed.blocks.length
    ? parsed.blocks
    : [createBaseBlock('paragraph')];
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const targetId = pageId || safe.activePageId;
  pushUndo(targetId);
  return commitDoc(withPage(doc.value, targetId, page => ({
    ...page,
    blocks,
    updatedAt: now(),
  })));
}

export function setScratchpadPage(patch = {}, pageId = null) {
  return commitDoc(withPage(doc.value, pageId, page => ({
    ...page,
    ...patch,
    updatedAt: now(),
  })));
}

export function updateScratchpadPage(id, patch = {}) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const pages = safe.pages.map(page => page.id === id ? { ...page, ...patch, updatedAt: now() } : page);
  const active = pages.find(page => page.id === safe.activePageId) || pages[0];
  return commitDoc({
    ...safe,
    pages,
    page: pageMeta(active),
    blocks: active.blocks,
  });
}

export function setQuickAccessOrder(order) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  return commitDoc({ ...safe, quickAccessOrder: Array.isArray(order) ? order : [] });
}

export function createScratchpadPage(patch = {}) {
  const block = createBaseBlock('paragraph');
  const page = { ...defaultPage({ title: patch.title || 'Untitled' }), ...patch, blocks: [block] };
  const safe = normalizeDoc(doc.value) || defaultDoc();
  return commitDoc({
    ...safe,
    activePageId: page.id,
    pages: [...safe.pages, page],
    page: pageMeta(page),
    blocks: page.blocks,
  });
}

export function selectScratchpadPage(id) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const active = safe.pages.find(page => page.id === id) || safe.pages[0];
  return commitDoc({
    ...safe,
    activePageId: active.id,
    page: pageMeta(active),
    blocks: active.blocks,
  });
}

export function duplicateScratchpadPage(id) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const src = safe.pages.find(page => page.id === id) || safe.pages[0];
  const copy = {
    ...clone(src),
    id: uid('page'),
    title: `${src.title || 'Untitled'} copy`,
    createdAt: now(),
    updatedAt: now(),
    blocks: src.blocks.map(block => ({ ...clone(block), id: uid('block'), createdAt: now(), updatedAt: now() })),
  };
  return commitDoc({
    ...safe,
    activePageId: copy.id,
    pages: [...safe.pages, copy],
    page: pageMeta(copy),
    blocks: copy.blocks,
  });
}

const IDEAS_INBOX_PATH = `${NOTAS_ROOT}/ideas-rapidas.md`;

// Captura rapida: agrega una idea a una nota fija "Ideas rápidas" SIN cambiar
// la pagina activa -- pensada para dispararse desde fuera de Scratchpad (ej.
// footer global) sin sacar al usuario de lo que esta haciendo. Cero
// navegacion, cero cambio de contexto visual: la friccion es lo que hace que
// una idea fugaz se pierda antes de anotarla.
export function capturarIdeaRapida(texto) {
  const value = String(texto || '').trim();
  if (!value) return { ok: false, error: 'texto vacío' };
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const existing = safe.pages.find(page => page.path === IDEAS_INBOX_PATH);
  const block = createBaseBlock('paragraph', { text: value });
  const inbox = existing
    ? { ...existing, blocks: [...existing.blocks, block], updatedAt: now() }
    : { ...defaultPage({ id: uid('page') }), title: 'Ideas rápidas', path: IDEAS_INBOX_PATH, blocks: [block] };
  const pages = existing
    ? safe.pages.map(page => page.id === inbox.id ? inbox : page)
    : [...safe.pages, inbox];
  const active = pages.find(page => page.id === safe.activePageId) || pages[0];
  commitDoc({ ...safe, pages, page: pageMeta(active), blocks: active.blocks });
  return { ok: true, pageId: inbox.id, blockCount: inbox.blocks.length };
}

export function deleteScratchpadPage(id) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  if (safe.pages.length <= 1) return safe;

  pushUndoDoc();
  const pages = safe.pages.filter(page => page.id !== id);
  const active = pages.find(page => page.id === safe.activePageId) || pages[0];
  return commitDoc({
    ...safe,
    activePageId: active.id,
    pages,
    page: pageMeta(active),
    blocks: active.blocks,
  });
}

export function addScratchpadBlock(afterId = null, type = 'paragraph', patch = {}, options = {}) {
  const pageId = options?.pageId || (normalizeDoc(doc.value) || defaultDoc()).activePageId;
  if (!options?.skipUndo) pushUndo(pageId);
  const block = createBaseBlock(type, patch);
  commitDoc(withPage(doc.value, pageId, page => {
    const blocks = [...(page.blocks || [])];
    const index = afterId ? blocks.findIndex(item => item.id === afterId) : -1;
    blocks.splice(index >= 0 ? index + 1 : blocks.length, 0, block);
    return { ...page, blocks, updatedAt: now() };
  }));
  return block;
}

export function updateScratchpadBlock(id, patch = {}, pageId = null) {
  return commitDoc(withPage(doc.value, pageId, page => ({
    ...page,
    blocks: page.blocks.map(block => block.id === id ? normalizeBlock({ ...block, ...patch, updatedAt: now() }) : block),
    updatedAt: now(),
  })));
}

export function updateScratchpadBlockOnPage(pageId, blockId, patch = {}) {
  const safe = doc.value || defaultDoc();
  let found = false;
  const pages = safe.pages.map(page => {
    if (page.id !== pageId) return page;
    const blocks = page.blocks.map(block => {
      if (block.id !== blockId) return block;
      found = true;
      return normalizeBlock({ ...block, ...patch, updatedAt: now() });
    });
    return { ...page, blocks, updatedAt: found ? now() : page.updatedAt };
  });
  if (!found) return { ok: false, pageId, blockId };
  const active = pages.find(page => page.id === safe.activePageId) || pages[0];
  commitDoc({ ...safe, pages, page: pageMeta(active), blocks: active.blocks });
  return { ok: true, pageId, blockId };
}

// Vacia el CONTENIDO del bloque, no solo `text` -- para tabla/tablero/imagen/
// enlace el contenido real vive en rows/columns/url, no en text, asi que
// limpiar solo text (como hacia antes) no tocaba nada en esos tipos. La
// estructura de columnas (tabla) y las columnas del tablero se mantienen --
// "vaciar" borra datos, no lo que ya armaste.
export function clearScratchpadBlock(id, pageId = null) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const targetId = pageId || safe.activePageId;
  const block = safe.pages.find(p => p.id === targetId)?.blocks.find(b => b.id === id);
  if (!block) return doc.value;
  pushUndo(targetId);
  const patch = { text: '' };
  if (block.type === 'todo') { patch.checked = false; patch.checkedItems = []; patch.todoNotes = []; }
  if (block.type === 'toggle') patch.childrenText = '';
  if (block.type === 'code') { patch.execution = null; patch.codeRevision = now(); }
  if (block.type === 'image') { patch.url = ''; patch.caption = ''; patch.alt = ''; }
  if (block.type === 'bookmark') { patch.url = ''; patch.title = ''; patch.description = ''; }
  if (block.type === 'mini_table') patch.rows = [];
  if (block.type === 'mini_kanban') patch.columns = (block.columns || []).map(col => ({ ...col, cards: [] }));
  return updateScratchpadBlock(id, patch, targetId);
}

export function isScratchpadBlockEmpty(block) {
  if (!block) return true;
  if (block.type === 'mini_table') return !(block.rows || []).length;
  if (block.type === 'mini_kanban') return !(block.columns || []).some(col => (col.cards || []).length);
  if (block.type === 'image') return !block.url;
  if (block.type === 'bookmark') return !block.url && !block.title && !block.description;
  return !block.text?.trim() && !block.childrenText?.trim();
}

// Limpia solo espacios en blanco de texto pegado: CRLF, espacios sueltos a
// fin de linea, non-breaking spaces, y lineas en blanco de sobra entre
// contenido (markdown "loose" con 1 linea en blanco entre CADA linea).
// NUNCA toca headings/titulos ni el contenido en si -- eso es trabajo del
// boton "convertir". Las lineas en blanco pegadas a un heading/fence/divider
// se respetan tal cual (son estructura, no basura).
function esLineaEstructural(line) {
  return /^#{1,6}(\s|$)/.test(line) || /^```/.test(line) || /^---+$/.test(line);
}

function colapsarLineasEnBlanco(text) {
  const lines = text.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== '') { out.push(lines[i]); continue; }
    let j = i;
    while (j < lines.length && lines[j].trim() === '') j++;
    const prev = out.length ? out[out.length - 1] : null;
    const next = j < lines.length ? lines[j] : null;
    if ((prev == null || esLineaEstructural(prev)) || (next == null || esLineaEstructural(next))) {
      out.push('');
    }
    i = j - 1;
  }
  return out.join('\n');
}

function normalizarTexto(text) {
  let t = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00A0/g, ' ');
  t = colapsarLineasEnBlanco(t);
  return t
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+$/g, '')
    .replace(/^\n+/, '');
}

export function normalizarBloque(id, pageId = null) {
  const safe = normalizeDoc(doc.value) || defaultDoc();
  const targetId = pageId || safe.activePageId;
  const block = safe.pages.find(p => p.id === targetId)?.blocks.find(b => b.id === id);
  if (!block) return getScratchpadDoc();
  pushUndo(targetId);
  return updateScratchpadBlock(id, { text: normalizarTexto(block.text) }, targetId);
}

export function expandirBloqueMd(id, pageId = null) {
  const targetId = pageId || (normalizeDoc(doc.value) || defaultDoc()).activePageId;
  pushUndo(targetId);
  return commitDoc(withPage(doc.value, targetId, page => {
    const idx = page.blocks.findIndex(block => block.id === id);
    if (idx < 0) return page;
    const nuevos = importMarkdown(page.blocks[idx].text || '').blocks;
    const blocks = [...page.blocks];
    blocks.splice(idx, 1, ...nuevos);
    return { ...page, blocks, updatedAt: now() };
  }));
}

export function deleteScratchpadBlock(id, pageId = null) {
  const targetId = pageId || (normalizeDoc(doc.value) || defaultDoc()).activePageId;
  pushUndo(targetId);
  return commitDoc(withPage(doc.value, targetId, page => {
    const blocks = page.blocks.filter(block => block.id !== id);
    return { ...page, blocks: blocks.length ? blocks : [createBaseBlock('paragraph')], updatedAt: now() };
  }));
}

export function duplicateScratchpadBlock(id, pageId = null) {
  const targetId = pageId || (normalizeDoc(doc.value) || defaultDoc()).activePageId;
  pushUndo(targetId);
  let copy = null;
  commitDoc(withPage(doc.value, targetId, page => {
    const blocks = [];
    for (const block of page.blocks) {
      blocks.push(block);
      if (block.id === id) {
        copy = normalizeBlock({ ...clone(block), id: uid('block'), createdAt: now(), updatedAt: now() });
        blocks.push(copy);
      }
    }
    return { ...page, blocks, updatedAt: now() };
  }));
  return copy;
}

export function moveScratchpadBlock(id, direction = 1, options = {}) {
  const targetId = options?.pageId || (normalizeDoc(doc.value) || defaultDoc()).activePageId;
  if (!options?.skipUndo) pushUndo(targetId);
  return commitDoc(withPage(doc.value, targetId, page => {
    const blocks = [...page.blocks];
    const from = blocks.findIndex(block => block.id === id);
    const delta = typeof direction === 'number' ? direction : direction === 'up' ? -1 : 1;
    const to = Math.max(0, Math.min(blocks.length - 1, from + delta));
    if (from < 0 || from === to) return page;
    const [item] = blocks.splice(from, 1);
    blocks.splice(to, 0, item);
    return { ...page, blocks, updatedAt: now() };
  }));
}

// --- API para la AI (view_invoke scratchpad.*) ----------------------------
// La AI razona con numeros de bloque (1-based), no con ids. addScratchpadBlock
// solo sabe "despues de tal id" y nunca al principio -- aca va la insercion
// por indice y la traduccion ref -> bloque.

export function insertarBloqueEnIndice(index, type = 'paragraph', patch = {}, pageId = null) {
  const targetId = pageId || (normalizeDoc(doc.value) || defaultDoc()).activePageId;
  pushUndo(targetId);
  const block = createBaseBlock(type, patch);
  commitDoc(withPage(doc.value, targetId, page => {
    const blocks = [...(page.blocks || [])];
    const raw = Number.isFinite(index) ? index : blocks.length;
    const i = Math.max(0, Math.min(raw, blocks.length));
    blocks.splice(i, 0, block);
    return { ...page, blocks, updatedAt: now() };
  }));
  return block;
}

export function enumerarBloquesActivos() {
  const blocks = Array.isArray(doc.value?.blocks) ? doc.value.blocks : [];
  return blocks.map((block, i) => {
    const md = blockToMarkdown(block);
    const preview = (md.split('\n').find(line => line.trim()) || '').slice(0, 80);
    const rows = String(block.text || '').split('\n').filter(line => line.length).length;
    return { n: i + 1, id: block.id, type: block.type, rows: rows || 1, preview };
  });
}

export function resolverRefBloque(ref) {
  const blocks = Array.isArray(doc.value?.blocks) ? doc.value.blocks : [];
  const s = String(ref ?? '').trim();
  if (/^\d+$/.test(s)) return blocks[Number(s) - 1] || null;
  return blocks.find(block => block.id === s) || null;
}

export function reemplazarFilaBloque(id, row, text) {
  const block = (doc.value.blocks || []).find(b => b.id === id);
  if (!block) return { ok: false, error: 'bloque no encontrado' };
  const idx = Number(row) - 1;
  if (block.type === 'mini_table') {
    const rows = [...(block.rows || [])];
    if (idx < 0 || idx >= rows.length) return { ok: false, error: 'fila fuera de rango' };
    pushUndo((normalizeDoc(doc.value) || defaultDoc()).activePageId);
    rows[idx] = { ...rows[idx], cells: String(text).split('|').map(c => c.trim()) };
    updateScratchpadBlock(id, { rows });
    return { ok: true, id, row };
  }
  const lines = String(block.text || '').split('\n');
  if (idx < 0 || idx >= lines.length) return { ok: false, error: 'fila fuera de rango' };
  pushUndo((normalizeDoc(doc.value) || defaultDoc()).activePageId);
  lines[idx] = String(text);
  updateScratchpadBlock(id, { text: lines.join('\n') });
  return { ok: true, id, row };
}

export function truncarTexto(text, maxChars = 8000) {
  const s = String(text || '');
  if (s.length <= maxChars) return s;
  return `${s.slice(0, maxChars)}\n\n…[truncado ${s.length - maxChars} caracteres]`;
}

export function transformScratchpadBlock(id, type = 'paragraph', pageId = null) {
  const targetId = pageId || (normalizeDoc(doc.value) || defaultDoc()).activePageId;
  pushUndo(targetId);
  return commitDoc(withPage(doc.value, targetId, page => ({
    ...page,
    blocks: page.blocks.map(block => {
      if (block.id !== id) return block;
      return normalizeBlock({
        ...createBaseBlock(type),
        id: block.id,
        text: block.text || '',
        label: block.label || '',
        createdAt: block.createdAt || now(),
        updatedAt: now(),
      });
    }),
    updatedAt: now(),
  })));
}

export function updateScratchpadTable(id, patch = {}, pageId = null) {
  const next = Array.isArray(patch) ? { rows: patch } : patch;
  return updateScratchpadBlock(id, next || {}, pageId);
}

export function updateScratchpadBoard(id, patch = {}, pageId = null) {
  const next = Array.isArray(patch) ? { columns: patch } : patch;
  return updateScratchpadBlock(id, next || {}, pageId);
}

export function getContenido() {
  return exportScratchpadMarkdown(doc.value);
}

export function setContenido(text = '') {
  const imported = normalizeDoc(importMarkdown(String(text || ''))) || defaultDoc();
  return commitDoc(imported);
}

export function appendContenido(text = '') {
  const current = exportScratchpadMarkdown(doc.value).trim();
  const extra = String(text || '').trim();
  return setContenido([current, extra].filter(Boolean).join('\n\n'));
}

export async function asegurarRaiz() {
  await ensureScratchpadDoc();
  return NOTAS_ROOT;
}

export async function escribirNota(path, contenido) {
  const safe = await ensureScratchpadDoc();
  const title = path.split('/').pop()?.replace(/\.md$/i, '') || 'Nota';
  const imported = normalizeDoc(importMarkdown(contenido)) || defaultDoc();
  const existing = safe.pages.find(page => page.path === path);
  const blocks = imported.blocks?.length ? imported.blocks.map(normalizeBlock) : [createBaseBlock('paragraph')];
  const page = {
    ...(existing ? clone(existing) : defaultPage({ id: uid('page') })),
    title,
    path,
    blocks,
    updatedAt: now(),
    createdAt: existing?.createdAt || now(),
  };
  const pages = existing
    ? safe.pages.map(item => item.id === existing.id ? page : item)
    : [...safe.pages, page];
  const next = {
    ...safe,
    activePageId: page.id,
    pages,
    page: pageMeta(page),
    blocks: page.blocks,
  };
  commitDoc(next, { autosave: false });
  await guardarDoc(next);
  return path;
}

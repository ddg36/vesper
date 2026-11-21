const html = (...args) => globalThis.html(...args);
const { useState, useEffect, useLayoutEffect, useRef } = globalThis.preactHooks;

import {
  addScratchpadBlock,
  blockToMarkdown,
  clearScratchpadBlock,
  copiar,
  createScratchpadPage,
  contarStats,
  deleteScratchpadBlock,
  deleteScratchpadPage,
  deshacer,
  rehacer,
  checkpointScratchpadUndo,
  checkpointScratchpadText,
  enumerarBloquesActivos,
  expandirBloqueMd,
  insertarBloqueEnIndice,
  normalizarBloque,
  reemplazarFilaBloque,
  resolverRefBloque,
  truncarTexto,
  hayDeshacer,
  hayRehacer,
  doc,
  duplicateScratchpadBlock,
  duplicateScratchpadPage,
  ensureScratchpadDoc,
  escribirNota,
  exportarPaginaJson,
  exportarPaginaMd,
  getSaveStatus,
  getScratchpadDoc,
  getScratchpadPage,
  guardarAhora,
  isScratchpadBlockEmpty,
  isScratchpadOnline,
  importarPaginaMarkdown,
  importarPaginaJson,
  limpiar,
  moveScratchpadBlock,
  onSaveStatus,
  pegarDesdePortapapeles,
  selectScratchpadPage,
  setQuickAccessOrder,
  setScratchpadPage,
  transformScratchpadBlock,
  updateScratchpadBlock,
  updateScratchpadBlockOnPage,
  updateScratchpadBoard,
  updateScratchpadPage,
  updateScratchpadTable,
} from '../scripts/notas.js?v=v50-notebook-run-provenance';
import { ScratchpadWorkspaceNav, ScratchpadHeader, ScratchpadPaneShell, ScratchpadBlockEditor, ScratchpadFileManager, ScratchpadFormView, ScratchpadNotebookToolbar, SCRATCHPAD_COMMANDS, filterSlashCommands } from '../../../components/scratchpad/index.js?v=v139-notebook-execution-nav';
import { NotesExplorer } from './notes-explorer.js?v=v17-explorer-slot-id';
import { ROOT as AF_ROOT, crearDir, escribir, leer, listar } from '../../../components/shared/aurora-files.js';
import { joinPaths } from '../../../components/shared/markdown-parser.js';
import { Toast } from '../../../components/shared/toast.js';
import { ConfirmDialog } from '../../../components/shared/confirm-dialog.js';
import { copiarTexto, leerTexto } from '../../../components/shared/clipboard.js';
import { setViewActions, clearViewActions } from '../../footer/scripts/registry.js';
import { usePersistedState } from '../../../components/shared/persisted-state.js';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { setTab, splitMode, splitPanes, setSplitPane, unsplitTo } from '../../../store.js';
import { chatActualId, cargarChats } from '../../ai-chat/scripts/chat/historial.js';
import { postJSON } from '../../../components/shared/api.js';
import { canvasHandoff, scratchpadChatHandoff, libraryResourceHandoff, consumeHandoff } from '../../../components/shared/handoffs.js';
import { Button as OrdenadoButton } from '../../../components/basics/button/Button.js';

const STATUS_LABEL = {
  idle: { text: 'Ready', tone: 'neutral' },
  pending: { text: 'Unsaved', tone: 'neutral' },
  saving: { text: 'Saving...', tone: 'neutral' },
  ok: { text: 'Saved', tone: 'ok' },
  error: { text: 'Save error', tone: 'error' },
};

function pickSlashCommand(commands, query) {
  const q = String(query || '').trim().toLowerCase();
  const match = commands.find((cmd) =>
    !q || cmd.label.toLowerCase().includes(q) || cmd.type.includes(q)
  );
  return match?.type || 'paragraph';
}

function exportFileName(value, fallback = 'nota', extension = 'md') {
  const clean = String(value || fallback)
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '').toLowerCase();
  return `${clean || fallback}.${extension}`;
}

function subscribeSignal(sig, cb) {
  if (typeof sig?.subscribe === 'function') return sig.subscribe(cb);
  const id = setInterval(() => cb(sig.value), 250);
  return () => clearInterval(id);
}

function pageFromDoc(snapshot) {
  return {
    ...(snapshot?.page || {}),
    blocks: Array.isArray(snapshot?.blocks) ? snapshot.blocks : [],
  };
}

const NOTEBOOK_EXECUTABLE_LANGS = new Set(['python', 'javascript', 'bash', 'json']);

function isNotebookExecutable(block) {
  return block?.type === 'code' && NOTEBOOK_EXECUTABLE_LANGS.has(block.lang || 'text');
}

function notebookTimeoutSec(block) {
  if ((block?.lang || '') === 'json') return null;
  return Math.max(1, Math.min(300, Math.round(Number(block?.timeoutSec) || 30)));
}

function isNotebookStale(block) {
  if (!isNotebookExecutable(block)) return false;
  if (!block.execution) return true;
  if (Number(block.execution.sourceRevision || 0) !== Number(block.codeRevision || 0)) return true;
  const executedLang = String(block.execution.runtimeLang || '');
  if (executedLang && executedLang !== String(block.lang || '')) return true;
  if (executedLang && block.execution.timeoutSec != null && Number(block.execution.timeoutSec) !== notebookTimeoutSec(block)) return true;
  return false;
}

function isNotebookFailed(block) {
  if (!isNotebookExecutable(block) || !block.execution) return false;
  return !block.execution.ok && !block.execution.cancelled;
}

function notebookRuntimeLang(lang) {
  if (lang === 'python') return 'py';
  if (lang === 'javascript') return 'js';
  return 'sh';
}

function createNotebookRunId(blockId) {
  const token = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `scratchpad-${blockId}-${token}`.slice(0, 128);
}

function notebookExecution(block, result = {}) {
  const output = [result?.stdout, result?.stderr, result?.error].filter(Boolean).join('\n').trim();
  const runtimeLang = String(block?.lang || '');
  const timeoutSec = notebookTimeoutSec(block);
  return {
    ok: !!result?.ok,
    output: output || String(result?.output || '(sin output)'),
    stdout: String(result?.stdout || ''),
    stderr: String(result?.stderr || ''),
    error: String(result?.error || ''),
    code: Number.isInteger(result?.code) ? result.code : null,
    durationMs: Math.max(0, Number(result?.duracion_ms ?? result?.durationMs) || 0),
    ranAt: Date.now(),
    count: Math.max(0, Number(block?.execution?.count) || 0) + 1,
    sourceRevision: Number(block?.codeRevision || 0),
    runtimeLang,
    timeoutSec,
    truncated: !!result?.truncated,
    cancelled: !!result?.cancelled,
    timedOut: !!(result?.timed_out || result?.timedOut),
  };
}

// Exportar es puro dado un objeto pagina (sin estado de panel) -- vive a
// nivel de modulo para que tanto cada ScratchpadPane (view-actions) como el
// cabezal compartido (Scratchpad()) lo llamen sobre la nota con foco, sin
// depender de un panel en particular.
async function exportToUser(name, content, extension = 'md') {
  const exportRoot = joinPaths(AF_ROOT, 'exports/scratchpad');
  await crearDir(exportRoot);
  const path = joinPaths(exportRoot, exportFileName(name, 'nota', extension));
  await escribir(path, content);
  Toast.show(`Exportado a user/${path}`, 'success');
  return path;
}

async function handleExportPage(pageToExport) {
  try {
    await exportToUser(pageToExport?.title || 'nota', exportarPaginaMd(pageToExport));
  } catch (error) {
    Toast.show(`No se pudo exportar: ${error?.message || error}`, 'error');
  }
}

async function handleExportPageJson(pageToExport) {
  try {
    await exportToUser(pageToExport?.title || 'nota', exportarPaginaJson(pageToExport), 'json');
  } catch (error) {
    Toast.show(`No se pudo exportar JSON: ${error?.message || error}`, 'error');
  }
}

// --- ScratchpadPane --------------------------------------------------------
// Todo lo que antes vivia soldado en Scratchpad(): edicion, teclado, undo,
// scroll, foco. Los dos paneles del split SIEMPRE miran la misma pagina
// activa GLOBAL (activePageId) -- cambiar de nota desde cualquiera de los
// dos cambia los dos juntos, como un espejo real. Cada panel si guarda su
// PROPIO cursor/scroll/superficie (uno puede estar en Bloques y el otro en
// Vista lectura de la MISMA nota), pero nunca páginas distintas: mostrar
// notas distintas lado a lado confundía más de lo que ayudaba.
function ScratchpadPane({
  isPrimary,
  snapshot,
  saveStatus,
  lastBlockType,
  setLastBlockType,
  onClosePane,
  apiRef,
  onPaneStateChange,
  onFocusPane,
  isFocused,
  notebookState,
  onNotebookRunCell,
  onNotebookRunFromHere,
  onNotebookStop,
}) {
  const [ui, setUi] = useState({
    activeBlockId: null,
    createPanelOpen: false,
    slash: { blockId: null, query: '', index: 0 },
  });
  const [surface, setSurface] = usePersistedState(isPrimary ? 'scratchpad_surface' : 'scratchpad_surface_pane_b', 'blocks');
  const [explorerMode, setExplorerMode] = usePersistedState(isPrimary ? 'scratchpad_explorer_mode' : 'scratchpad_explorer_mode_pane_b', 'read');
  // La línea Markdown es estable entre recargas y entre Bloques/Explorar;
  // scrollTop no lo es (cada renderer tiene alturas distintas). Se guarda por
  // nota y superficie para no llevar la posición de una nota a otra. Panel B
  // usa su propia clave: si ambos paneles miran la misma nota a la vez, cada
  // uno mantiene su propio scroll en vez de pisarse entre si.
  const [savedScrollByPage, setSavedScrollByPage] = usePersistedState(
    isPrimary ? 'scratchpad_scroll_by_page_v1' : 'scratchpad_scroll_by_page_pane_b_v1', {});
  const [explorerHeadings, setExplorerHeadings] = useState([]);
  const [explorerStats, setExplorerStats] = useState(null);
  // Id unico por instancia -- en modo split el Portal del toolbar de Explorar
  // (getElementById) siempre pegaria en la primera instancia encontrada,
  // mostrando los botones de una nota sobre la otra.
  const [explorerSlotId] = useState(() => `sp-explorer-toolbar-slot-${Math.random().toString(36).slice(2)}`);
  const scrollPosRef = useRef({ blocks: 0, explorer: 0 });
  const pendingHeadingRef = useRef(null);
  // 'end' = al enfocar el próximo bloque activo, ir a su ÚLTIMA fila (no la
  // primera). Lo pide el Backspace que borra un bloque: el cursor debe caer al
  // final del bloque anterior, como en cualquier editor.
  const pendingFocusCaretRef = useRef('start');
  const restoredScrollKeysRef = useRef(new Set());
  const [restoreToken, setRestoreToken] = useState(0);
  const currentDoc = snapshot || getScratchpadDoc();
  const effectivePageId = currentDoc.activePageId;

  function computeBlockLineRanges(blocks) {
    let cursor = 3; // linea1 = "# titulo", linea2 = vacia, bloques arrancan en linea3
    return blocks.map(block => {
      const lineCount = blockToMarkdown(block).split('\n').length;
      const range = { blockId: block.id, startLine: cursor, endLine: cursor + lineCount - 1 };
      cursor += lineCount;
      return range;
    });
  }

  function currentLine(surfaceKind) {
    const container = docScrollRef.current;
    if (!container) return null;
    const top = container.getBoundingClientRect().top;
    if (surfaceKind === 'explorer') {
      const nodes = [...container.querySelectorAll('[data-md-line]')];
      if (!nodes.length) return null;
      let best = nodes[0];
      nodes.forEach(el => { if (el.getBoundingClientRect().top - top <= 80) best = el; });
      return parseInt(best.getAttribute('data-md-line'), 10) || null;
    }
    const rows = [...container.querySelectorAll('[data-block-id]')];
    const ranges = computeBlockLineRanges(currentDoc.blocks);
    let bestLine = container.scrollTop <= 4 ? 1 : null;
    rows.forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.top - top > 80) return;
      const range = ranges.find(x => x.blockId === el.getAttribute('data-block-id'));
      if (!range) return;
      const scrolledIntoBlock = r.height > 0 ? Math.min(1, Math.max(0, (top - r.top) / r.height)) : 0;
      bestLine = Math.round(range.startLine + scrolledIntoBlock * (range.endLine - range.startLine));
    });
    return bestLine ?? (ranges[0]?.startLine ?? 1);
  }

  function scrollToLine(surfaceKind, line) {
    if (line == null) return false;
    const container = docScrollRef.current;
    if (!container) return false;
    if (surfaceKind === 'explorer') {
      const nodes = [...container.querySelectorAll('[data-md-line]')];
      if (!nodes.length) return false;
      let target = nodes[0];
      for (const el of nodes) {
        if (parseInt(el.getAttribute('data-md-line'), 10) <= line) target = el; else break;
      }
      target.scrollIntoView({ block: 'start' });
      return true;
    }
    if (line <= 2) { container.scrollTop = 0; return true; }
    const ranges = computeBlockLineRanges(currentDoc.blocks);
    let targetRange = ranges.find(r => line >= r.startLine && line <= r.endLine);
    if (!targetRange && ranges.length) {
      targetRange = ranges.reduce((best, r) => (!best || Math.abs(r.startLine - line) < Math.abs(best.startLine - line)) ? r : best, null);
    }
    if (!targetRange) return false;
    const el = container.querySelector(`[data-block-id="${targetRange.blockId}"]`);
    if (!el) return false;
    el.scrollIntoView({ block: 'start' });
    const span = targetRange.endLine - targetRange.startLine;
    if (span > 0) {
      const frac = Math.min(1, Math.max(0, (line - targetRange.startLine) / span));
      const h = el.getBoundingClientRect().height;
      container.scrollTop += frac * h;
    }
    return true;
  }

  const paneRootRef = useRef(null);
  const docScrollRef = { current: null };
  Object.defineProperty(docScrollRef, 'current', {
    get: () => paneRootRef.current?.querySelector('.sp-doc-scroll') || null,
  });

  function changeSurface(next) {
    rememberScrollPosition();
    pendingHeadingRef.current = currentLine(surface);
    setRestoreToken(t => t + 1);
    setSurface(next);
  }

  useLayoutEffect(() => {
    if (surface !== 'blocks') return;
    if (scrollToLine(surface, pendingHeadingRef.current)) return;
    const docEl = docScrollRef.current;
    if (docEl) docEl.scrollTop = scrollPosRef.current[surface] || 0;
  }, [surface, restoreToken]);

  function rememberScrollPosition() {
    const pid = effectivePageId;
    const line = currentLine(surface);
    const docEl = docScrollRef.current;
    if (docEl) scrollPosRef.current[surface] = docEl.scrollTop;
    if (!pid || !Number.isFinite(line)) return;
    setSavedScrollByPage(previous => {
      const all = previous && typeof previous === 'object' ? previous : {};
      const page = all[pid] && typeof all[pid] === 'object' ? all[pid] : {};
      if (page[surface]?.line === line) return all;
      return { ...all, [pid]: { ...page, [surface]: { line } } };
    });
  }

  // Al volver a montar el módulo, el hook primero entrega el espejo local y
  // luego puede hidratar desde DB. Restauramos una sola vez por nota/superficie
  // para que el propio evento scroll no nos devuelva hacia atrás continuamente.
  useEffect(() => {
    const pid = effectivePageId;
    const key = `${pid || ''}:${surface}`;
    const line = savedScrollByPage?.[pid]?.[surface]?.line;
    if (!pid || !Number.isFinite(line) || restoredScrollKeysRef.current.has(key)) return;
    restoredScrollKeysRef.current.add(key);
    pendingHeadingRef.current = line;
    setRestoreToken(token => token + 1);
  }, [effectivePageId, savedScrollByPage, surface]);

  useEffect(() => {
    const scroller = docScrollRef.current;
    if (!scroller) return undefined;
    let timer = null;
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(rememberScrollPosition, 220);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      scroller.removeEventListener('scroll', onScroll);
    };
  }, [surface, effectivePageId]);

  function handleOpenPage(pid, { surface: nextSurface } = {}) {
    if (pid) handleSelectPage(pid);
    pendingHeadingRef.current = null;
    setSurface(nextSurface || 'blocks');
  }

  async function importFilesToDatabase(fileList) {
    const selected = Array.from(fileList || []).filter(f => /\.(md|json)$/i.test(f.name));
    if (!selected.length) { Toast.show('No se seleccionaron archivos .md o .json', 'warning'); return; }
    let imported = 0;
    for (const file of selected) {
      if (/\.json$/i.test(file.name)) {
        importarPaginaJson(await file.text());
        imported += 1;
        continue;
      }
      const relative = file.webkitRelativePath || file.name;
      const sourceId = `imported/${String(relative).replace(/[\\]+/g, '/')}`;
      await escribirNota(sourceId, await file.text());
      imported += 1;
    }
    setSurface('blocks');
    Toast.show(`${imported} archivo(s) importado(s) a tus Notas`, 'success');
  }

  // Files es un explorador de los archivos autorizados del usuario. Abrir un
  // Markdown lo lleva a Notas como una copia editable: no se sobrescribe ni se
  // ejecuta el archivo local por el mero hecho de mirarlo.
  async function importWorkspaceMarkdown(path) {
    if (!/\.md$/i.test(String(path || ''))) {
      throw new Error('Sólo se pueden importar archivos Markdown (.md) a Notas');
    }
    const content = await leer(path);
    await escribirNota(path, content);
    return { path, chars: content.length, imported: true, sourceModified: false };
  }

  async function handleOpenWorkspaceFile(path) {
    try {
      await importWorkspaceMarkdown(path);
      setSurface('blocks');
      Toast.show('Markdown abierto como nota editable. El archivo original no cambió.', 'success');
    } catch (error) {
      if (/Sólo se pueden importar/.test(String(error?.message || error))) {
        Toast.show('Por ahora Archivos abre Markdown en Notas; los demás formatos siguen disponibles para administrar.', 'warning');
        return;
      }
      Toast.show(`No se pudo abrir el archivo: ${error?.message || error}`, 'error');
    }
  }

  const page = pageFromDoc(currentDoc);

  useEffect(() => {
    if (!isPrimary) return undefined;
    return registerAIView({
      id: 'scratchpad',
      description: 'Notas estructuradas de Aurora. Permite inspeccionar páginas y añadir ideas.',
      actions: {
        status: {
          description: 'Resume la página activa y el estado de guardado.',
          readOnly: true,
          run: () => {
            const state = getScratchpadDoc();
            const active = pageFromDoc(state);
            return {
              online: isScratchpadOnline(),
              saveStatus: getSaveStatus(),
              page: { id: active.id, title: active.title, blocks: active.blocks.length },
              stats: contarStats(active),
            };
          },
        },
        list_pages: {
          description: 'Lista las páginas disponibles sin devolver todo su contenido.',
          readOnly: true,
          run: () => {
            const state = getScratchpadDoc();
            return (state?.pages || []).map(item => ({ id: item.id, title: item.title, active: item.id === state.activePageId }));
          },
        },
        files_list: {
          description: 'Lista archivos y carpetas autorizados de Aurora Files. No lee contenido ni modifica el disco.',
          readOnly: true,
          input: { path: { type: 'string', maxLength: 1000 } },
          run: async ({ path = AF_ROOT } = {}) => ({ path: String(path || AF_ROOT), entries: await listar(path || AF_ROOT) }),
        },
        files_import_markdown: {
          description: 'Importa un Markdown local autorizado a una copia editable de Notas. El archivo de origen no se modifica.',
          input: { path: { type: 'string', required: true, maxLength: 1000 } },
          run: ({ path }) => importWorkspaceMarkdown(path),
        },
        export_page_json: {
          description: 'Exporta la página activa como JSON portable de Aurora, listo para volver a importar sin perder tipos ni metadatos.',
          readOnly: true,
          input: { maxChars: { type: 'number', minimum: 200, maximum: 40000 } },
          run: ({ maxChars = 40000 } = {}) => {
            const active = pageFromDoc(getScratchpadDoc());
            return {
              pageId: active.id,
              title: active.title,
              format: 'aurora-scratchpad-page',
              json: truncarTexto(exportarPaginaJson(active), maxChars),
            };
          },
        },
        import_page: {
          description: 'Crea una página nueva desde Markdown o JSON exportado por Aurora. No reemplaza ni modifica la nota abierta.',
          input: {
            format: { type: 'string', required: true, enum: ['markdown', 'json'] },
            content: { type: 'string', required: true, maxLength: 200000 },
            title: { type: 'string', maxLength: 200 },
          },
          run: async ({ format, content, title = '' } = {}) => {
            const raw = String(content || '');
            if (!raw.trim()) throw new Error('content no puede estar vacío');
            if (raw.length > 200000) throw new Error('content excede 200000 caracteres');
            const next = format === 'json'
              ? importarPaginaJson(raw)
              : format === 'markdown'
                ? importarPaginaMarkdown(raw, { title })
                : (() => { throw new Error('format debe ser markdown o json'); })();
            const created = pageFromDoc(next);
            await guardarAhora();
            return { pageId: created.id, title: created.title, blocks: created.blocks.length, format };
          },
        },
        append: {
          description: 'Añade un bloque de texto al final de la página activa.',
          input: { text: { type: 'string', required: true, maxLength: 12000 } },
          run: async ({ text }) => {
            const value = String(text || '').trim();
            if (!value) throw new Error('scratchpad.append requiere text');
            if (value.length > 12000) throw new Error('text excede 12000 caracteres');
            const state = getScratchpadDoc();
            const active = pageFromDoc(state);
            const lastId = active.blocks[active.blocks.length - 1]?.id || null;
            const block = addScratchpadBlock(lastId, 'paragraph', { text: value });
            await guardarAhora();
            return { blockId: block.id, pageId: active.id, chars: value.length };
          },
        },
        read_page: {
          description: 'Devuelve la página activa como markdown. ref opcional (número de bloque o id) para leer un solo bloque. maxChars trunca (default 8000).',
          readOnly: true,
          input: {
            ref: { type: 'string' },
            maxChars: { type: 'number', minimum: 200, maximum: 40000 },
          },
          run: ({ ref, maxChars = 8000 }) => {
            const active = pageFromDoc(getScratchpadDoc());
            if (ref != null && String(ref).trim()) {
              const block = resolverRefBloque(ref);
              if (!block) throw new Error(`bloque no encontrado: ${ref}`);
              return { pageId: active.id, ref, markdown: truncarTexto(blockToMarkdown(block), maxChars) };
            }
            return {
              pageId: active.id, title: active.title, blocks: active.blocks.length,
              markdown: truncarTexto(exportarPaginaMd(active), maxChars),
            };
          },
        },
        list_blocks: {
          description: 'Enumera los bloques de la página activa (número, tipo, preview) sin devolver todo el contenido.',
          readOnly: true,
          run: () => enumerarBloquesActivos(),
        },
        insert_block: {
          description: 'Inserta un bloque nuevo. after = número de bloque tras el cual insertar (0 = al inicio, omitir = al final). Si va title, antes se inserta un heading_3.',
          input: {
            type: { type: 'string', enum: ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bullet', 'todo', 'quote', 'code', 'callout', 'form_field', 'drawing'] },
            text: { type: 'string', maxLength: 12000 },
            title: { type: 'string', maxLength: 200 },
            after: { type: 'number', minimum: 0 },
          },
          run: async ({ type = 'paragraph', text = '', title = '', after }) => {
            const total = (getScratchpadDoc()?.blocks || []).length;
            let index = Math.max(0, Math.min(Number.isFinite(after) ? after : total, total));
            const created = [];
            if (String(title).trim()) {
              const h = insertarBloqueEnIndice(index, 'heading_3', { text: String(title).trim() });
              created.push({ n: index + 1, id: h.id, type: 'heading_3' });
              index += 1;
            }
            const block = insertarBloqueEnIndice(index, type, { text: String(text) });
            created.push({ n: index + 1, id: block.id, type });
            await guardarAhora();
            return { created };
          },
        },
        update_block: {
          description: 'Reemplaza o agrega texto a un bloque completo. ref = número de bloque o id. mode: replace (default) | append.',
          input: {
            ref: { type: 'string', required: true },
            text: { type: 'string', required: true, maxLength: 12000 },
            mode: { type: 'string', enum: ['replace', 'append'] },
          },
          run: async ({ ref, text, mode = 'replace' }) => {
            const block = resolverRefBloque(ref);
            if (!block) throw new Error(`bloque no encontrado: ${ref}`);
            const next = mode === 'append' && block.text ? `${block.text}\n${text}` : String(text);
            updateScratchpadBlock(block.id, { text: next });
            await guardarAhora();
            return { id: block.id, type: block.type, chars: next.length };
          },
        },
        update_row: {
          description: 'Reemplaza una sola fila (línea) de un bloque lista/tarea/texto/tabla sin tocar el resto. row = 1-based. En tabla, separá celdas con "|".',
          input: {
            ref: { type: 'string', required: true },
            row: { type: 'number', required: true, minimum: 1 },
            text: { type: 'string', required: true, maxLength: 4000 },
          },
          run: async ({ ref, row, text }) => {
            const block = resolverRefBloque(ref);
            if (!block) throw new Error(`bloque no encontrado: ${ref}`);
            const res = reemplazarFilaBloque(block.id, row, text);
            if (!res.ok) throw new Error(res.error);
            await guardarAhora();
            return res;
          },
        },
        set_task_checked: {
          description: 'Marca o desmarca una fila de un bloque de tareas sin cambiar su texto. ref = número de bloque o id; row es 1-based.',
          input: {
            ref: { type: 'string', required: true },
            row: { type: 'number', required: true, minimum: 1 },
            checked: { type: 'boolean', required: true },
          },
          run: async ({ ref, row, checked }) => {
            const block = resolverRefBloque(ref);
            if (!block) throw new Error(`bloque no encontrado: ${ref}`);
            if (block.type !== 'todo') throw new Error(`el bloque ${ref} no es una lista de tareas`);
            const lines = String(block.text || '').split('\n');
            const index = Number(row) - 1;
            if (!Number.isInteger(index) || index < 0 || index >= lines.length) throw new Error(`fila ${row} fuera de rango`);
            const checkedItems = Array.isArray(block.checkedItems) ? [...block.checkedItems] : [];
            while (checkedItems.length < lines.length) checkedItems.push(!!block.checked);
            checkedItems[index] = !!checked;
            updateScratchpadBlock(block.id, { checkedItems, checked: checkedItems.every(Boolean) });
            await guardarAhora();
            return { id: block.id, row: index + 1, checked: checkedItems[index], complete: checkedItems.every(Boolean) };
          },
        },
        set_task_note: {
          description: 'Guarda o reemplaza el comentario de una fila de tarea sin cambiar su texto ni su check. ref = número de bloque o id; row es 1-based.',
          input: {
            ref: { type: 'string', required: true },
            row: { type: 'number', required: true, minimum: 1 },
            note: { type: 'string', required: true, maxLength: 4000 },
          },
          run: async ({ ref, row, note }) => {
            const block = resolverRefBloque(ref);
            if (!block) throw new Error(`bloque no encontrado: ${ref}`);
            if (block.type !== 'todo') throw new Error(`el bloque ${ref} no es una lista de tareas`);
            const lines = String(block.text || '').split('\n');
            const index = Number(row) - 1;
            if (!Number.isInteger(index) || index < 0 || index >= lines.length) throw new Error(`fila ${row} fuera de rango`);
            const todoNotes = Array.isArray(block.todoNotes) ? [...block.todoNotes] : [];
            while (todoNotes.length < lines.length) todoNotes.push('');
            todoNotes[index] = String(note || '').slice(0, 4000);
            updateScratchpadBlock(block.id, { todoNotes });
            await guardarAhora();
            return { id: block.id, row: index + 1, note: todoNotes[index] };
          },
        },
      },
    });
  }, [isPrimary]);

  function patchUi(patch) {
    setUi((prev) => ({ ...prev, ...patch }));
  }

  function setSlash(blockId, query = '') {
    patchUi({ slash: { blockId, query, index: 0 } });
  }

  function hoverSlash(blockId, index) {
    if (ui.slash.blockId !== blockId) return;
    patchUi({ slash: { ...ui.slash, index } });
  }

  function moveSlash(dir) {
    const filtered = filterSlashCommands(SCRATCHPAD_COMMANDS, ui.slash.query);
    if (!filtered.length) return;
    const next = ((ui.slash.index || 0) + dir + filtered.length) % filtered.length;
    patchUi({ slash: { ...ui.slash, index: next } });
  }

  function focusBlock(blockId) {
    patchUi({ activeBlockId: blockId, slash: { blockId: null, query: '' } });
  }

  function focusNotebookBlock(blockId) {
    if (!blockId) return false;
    focusBlock(blockId);
    requestAnimationFrame(() => {
      const root = paneRootRef.current?.querySelector(`[data-block-id="${blockId}"]`);
      if (!root) return;
      const editor = root.querySelector('.sp-code-text, .sp-editable, [data-list-line]');
      editor?.focus?.();
      root.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    return true;
  }

  function resetForDoc(next) {
    patchUi({
      activeBlockId: next?.blocks?.[0]?.id || null,
      createPanelOpen: false,
      slash: { blockId: null, query: '', index: 0 },
    });
    const docEl = docScrollRef.current;
    if (docEl) docEl.scrollTop = 0;
  }

  // Deshacer/rehacer NO puede usar resetForDoc: ese salta al primer bloque y
  // manda el scroll arriba (es para cambio de pagina). En el historial hay que
  // quedarse donde estaba el cursor, si no cada Ctrl+Z te expulsa del bloque.
  function captureCaret() {
    const el = document.activeElement;
    if (!el || typeof el.selectionStart !== 'number') return null;
    const root = el.closest?.('[data-block-id]');
    if (!root || !paneRootRef.current?.contains(root)) return null;
    return {
      blockId: root.getAttribute('data-block-id'),
      line: el.getAttribute('data-list-line'),
      start: el.selectionStart,
      end: el.selectionEnd,
      scrollTop: docScrollRef.current?.scrollTop || 0,
    };
  }

  function applyHistory(next, caret) {
    const blocks = next?.blocks || [];
    const keep = blocks.some(b => b.id === ui.activeBlockId) ? ui.activeBlockId : (blocks[0]?.id || null);
    patchUi({ activeBlockId: keep, slash: { blockId: null, query: '', index: 0 } });
    if (!caret) return;
    requestAnimationFrame(() => {
      const docEl = docScrollRef.current;
      if (docEl) docEl.scrollTop = caret.scrollTop;
      const root = paneRootRef.current?.querySelector(`[data-block-id="${caret.blockId}"]`);
      const el = caret.line != null
        ? root?.querySelector(`[data-list-line="${caret.line}"]`)
        : root?.querySelector('.sp-editable');
      if (!el) return;
      el.focus();
      const max = el.value.length;
      el.setSelectionRange(Math.min(caret.start, max), Math.min(caret.end, max));
    });
  }

  function insertBlockAfter(afterId, type = 'paragraph', patch = {}, options = {}) {
    const next = addScratchpadBlock(afterId, type, patch, { ...options, pageId: effectivePageId });
    focusBlock(next.id);
    return next;
  }

  function insertBlockBefore(blockId, type = 'paragraph', patch = {}) {
    const blocks = currentDoc.blocks || [];
    const index = Math.max(0, blocks.findIndex(b => b.id === blockId));
    const next = insertarBloqueEnIndice(index, type, patch, effectivePageId);
    focusBlock(next.id);
    return next;
  }

  function focusEdgeBlock(edge = 'start') {
    const blocks = currentDoc.blocks || [];
    const target = edge === 'end' ? blocks[blocks.length - 1] : blocks[0];
    if (!target) return false;
    const root = paneRootRef.current?.querySelector(`[data-block-id="${target.id}"]`);
    if (!root) return false;
    const editables = root.querySelectorAll('[data-list-line], .sp-editable');
    const el = edge === 'end' ? editables[editables.length - 1] : editables[0];
    if (!el) return false;
    el.focus();
    if (typeof el.setSelectionRange === 'function') {
      const pos = edge === 'end' ? el.value.length : 0;
      el.setSelectionRange(pos, pos);
    }
    root.scrollIntoView({ block: 'nearest' });
    return true;
  }

  // Crear/duplicar/borrar/seleccionar notas cambian la pagina activa GLOBAL:
  // los dos paneles del split la siguen siempre (ver comentario arriba de
  // ScratchpadPane), asi que da igual desde que panel se dispare esto.
  function handleCreatePage() {
    const next = createScratchpadPage({ title: 'Untitled' });
    resetForDoc(next);
    return next;
  }

  function handleSelectPage(id) {
    // El guard de restoredScrollKeysRef existe para que el auto-guardado de
    // scroll (cada vez que savedScrollByPage cambia) no reste-restaure la
    // MISMA nota mientras seguís scrolleando en ella. Pero eso mismo hacía
    // que volver a una nota YA visitada esta sesión se quedara pegada en 0:
    // el guard ya estaba puesto de la primera visita y el efecto de restore
    // nunca se volvía a disparar. Se limpia solo la nota destino -> cambiar
    // de nota siempre cuenta como "visita nueva" para el restore.
    restoredScrollKeysRef.current.delete(`${id}:${surface}`);
    const next = selectScratchpadPage(id);
    resetForDoc(next);
    return next;
  }

  function handleDuplicatePage(id) {
    const next = duplicateScratchpadPage(id);
    resetForDoc(next);
    return next;
  }

  async function handleDeletePage(id) {
    const item = currentDoc.pages.find((entry) => entry.id === id);
    if (currentDoc.pages.length > 1 && !(await ConfirmDialog.show({ title: 'Eliminar nota', message: `Delete "${item?.title || 'Untitled'}"?`, confirmLabel: 'Delete', danger: true }))) {
      return currentDoc;
    }
    if (notebookState?.pageId === id && notebookState.status === 'running') {
      await onNotebookStop?.();
    }
    const next = deleteScratchpadPage(id);
    resetForDoc(next);
    return next;
  }

  function handleTextChange(blockId, text, extraPatch) {
    checkpointScratchpadText(effectivePageId, text, blockId);
    updateScratchpadBlock(blockId, { text, ...extraPatch }, effectivePageId);
  }

  function handleBlockPatch(blockId, patch = {}) {
    // Preferencias/estado derivado de runtime se guardan, pero no deben
    // ensuciar el historial de edición del documento. `execution` pertenece
    // a la celda Notebook, aunque correr/limpiar no sea una edición manual.
    const keys = Object.keys(patch);
    if (keys.length === 1 && (keys[0] === 'collapsed' || keys[0] === 'execution' || keys[0] === 'executionHistory')) {
      return updateScratchpadBlock(blockId, patch, effectivePageId);
    }
    // Inputs que cambian texto se agrupan como tipeo; los controles restantes
    // (tipo, URL, estado, tabla, tablero...) son una acción discreta.
    const textPatch = ['text', 'childrenText', 'caption', 'alt', 'title', 'label', 'todoNotes', 'description']
      .some(key => Object.hasOwn(patch, key));
    if (textPatch) checkpointScratchpadText(effectivePageId, null, blockId);
    else checkpointScratchpadUndo(effectivePageId);
    return updateScratchpadBlock(blockId, patch, effectivePageId);
  }

  function handleNotebookAdvance(blockId, lang = 'python') {
    const blocks = currentDoc.blocks || [];
    const index = blocks.findIndex((item) => item.id === blockId);
    const next = index >= 0 ? blocks[index + 1] : null;
    if (next?.id) {
      focusBlock(next.id);
      return next;
    }
    return insertBlockAfter(blockId, 'code', { lang });
  }

  function handleOpenCanvas(block) {
    if (!block) return;
    const detail = {
      code: block.text || '',
      lang: block.lang || 'text',
      tab: block.lang === 'html' ? 'preview' : 'codigo',
      source: { view: 'scratchpad', pageId: page.id, pageTitle: page.title || 'Nota', blockId: block.id },
    };
    canvasHandoff.value = detail;
    setTab('aiChat');
  }

  function handleReorderQuickAccess(order) {
    setQuickAccessOrder(order);
  }

  async function handleSaveBlock(block) {
    try {
      await exportToUser(
        String(block?.text || block?.type || 'bloque').trim().slice(0, 40),
        blockToMarkdown(block),
      );
    } catch (error) {
      Toast.show(`No se pudo exportar: ${error?.message || error}`, 'error');
    }
  }

  async function handleCopyBlock(block, index) {
    const markdown = blockToMarkdown(block);
    if (block.type === 'todo' || block.type === 'bullet') {
      const numbered = markdown
        .split('\n')
        .map((line, rowIndex) => `${rowIndex + 1} ${line}`)
        .join('\n');
      await copiarTexto(numbered);
      return;
    }
    const prefix = Number.isFinite(index) ? `${index + 1} ` : '';
    await copiarTexto(`${prefix}${markdown}`);
  }

  async function handlePasteBlock(block) {
    const clip = await leerTexto();
    if (!clip) return;
    const next = block.text ? `${block.text}\n${clip}` : clip;
    handleTextChange(block.id, next);
  }

  // Task 26: mandar un bloque a la pestaña Prompts para reutilizarlo.
  async function handleSendBlockToPrompts(block) {
    try {
      const { guardarPrompt } = await import('../../prompts/scripts/guardar.js');
      const nombre = (block.label || block.text || 'Bloque de nota').split('\n').find(Boolean)?.slice(0, 60) || 'Bloque de nota';
      await guardarPrompt({ nombre, contenido: blockToMarkdown(block), categoria: 'notas', tags: null });
      Toast.show('Bloque guardado en Prompts', 'success');
    } catch (error) {
      Toast.show(`No se pudo mandar a Prompts: ${error?.message || error}`, 'error');
    }
  }

  // Task 21: mejorar un bloque con IA -- se manda al chat de Aurora con la
  // instruccion pre-cargada; la IA responde y el usuario decide si lo pega.
  function handleImproveBlock(block) {
    const detail = {
      code: blockToMarkdown(block),
      lang: 'markdown',
      tab: 'codigo',
      prompt: 'Mejorá la redacción y claridad de este bloque de notas sin cambiar su intención. Devolvé solo el texto mejorado en el mismo formato.',
      source: { view: 'scratchpad', pageId: page.id, blockId: block.id, intent: 'improve' },
    };
    canvasHandoff.value = detail;
    setTab('aiChat');
  }

  async function handleClearBlock(block) {
    if (isScratchpadBlockEmpty(block)) return;
    if (!(await ConfirmDialog.show({ title: 'Vaciar bloque', message: '¿Seguro que querés vaciar este bloque?', confirmLabel: 'Vaciar', danger: true }))) return;
    clearScratchpadBlock(block.id, effectivePageId);
  }

  function handleExpandBlock(block) {
    if (!block.text?.trim()) return;
    expandirBloqueMd(block.id, effectivePageId);
  }

  function handleNormalizeBlock(block) {
    if (!block.text?.trim()) return;
    normalizarBloque(block.id, effectivePageId);
  }

  function handleTodoToggle(block, index, checked) {
    const lines = String(block.text || '').split('\n');
    const checkedItems = Array.isArray(block.checkedItems) ? [...block.checkedItems] : [];
    while (checkedItems.length < lines.length) checkedItems.push(!!block.checked);
    checkedItems[index] = checked;
    checkpointScratchpadUndo(effectivePageId);
    updateScratchpadBlock(block.id, { checkedItems, checked: checkedItems.every(Boolean) }, effectivePageId);
  }

  async function handleDeleteBlock(blockId, caret = 'start') {
    const blocks = Array.isArray(currentDoc.blocks) ? currentDoc.blocks : [];
    const index = blocks.findIndex((block) => block.id === blockId);
    const fallback = index > 0 ? blocks[index - 1] : blocks[index + 1];
    if (notebookState?.pageId === effectivePageId && notebookState?.runningBlockId === blockId && notebookState.status === 'running') {
      await onNotebookStop?.();
    }
    const next = deleteScratchpadBlock(blockId, effectivePageId);
    const nextPage = isPrimary ? next : getScratchpadPage(effectivePageId);
    const focusId = nextPage.blocks.find((block) => block.id === fallback?.id)?.id || nextPage.blocks[0]?.id || null;
    pendingFocusCaretRef.current = index > 0 ? caret : 'start';
    focusBlock(focusId);
    return next;
  }

  function handleDuplicateBlock(blockId) {
    const next = duplicateScratchpadBlock(blockId, effectivePageId);
    if (next?.id) focusBlock(next.id);
    return next;
  }

  function handleTransformBlock(blockId, type = 'paragraph') {
    if (type && type !== 'paragraph') setLastBlockType(type);
    const next = transformScratchpadBlock(blockId, type, effectivePageId);
    focusBlock(blockId);
    return next;
  }

  function handlePasteImage(url) {
    if (!url) return;
    insertBlockAfter(ui.activeBlockId, 'image', {
      url,
      caption: 'Pasted image',
      text: 'Pasted image',
    });
  }

  function handleSlashPick(blockId, type) {
    handleTransformBlock(blockId, type);
    updateScratchpadBlock(blockId, { text: '' }, effectivePageId);
    focusBlock(blockId);
  }

  async function handlePasteDoc() {
    const next = await pegarDesdePortapapeles(effectivePageId);
    resetForDoc(isPrimary ? next : getScratchpadPage(effectivePageId));
    return next;
  }

  async function handleClear() {
    const titulo = page.title || 'esta nota';
    if (!(await ConfirmDialog.show({ title: 'Vaciar nota', message: `¿Vaciar "${titulo}"? Las demás notas no se tocan. Podés revertir con el botón Revertir.`, confirmLabel: 'Vaciar', danger: true }))) return currentDoc;
    const next = limpiar(effectivePageId);
    resetForDoc(isPrimary ? next : getScratchpadPage(effectivePageId));
    return next;
  }

  // Unico lugar que decide el tipo de un bloque nuevo sin tipo explicito --
  // todos los caminos para crear un bloque (boton de abajo, "+" por fila,
  // Enter al final de un bloque) llaman esto en vez de reinventar su propia
  // regla cada uno; asi "heredar el tipo del bloque de arriba" se comporta
  // igual sin importar por donde se creo el bloque nuevo.
  function nextBlockType(afterId, explicitType) {
    // 'paragraph' llega hardcodeado como default desde varios callers (el
    // boton "+" por fila, el estado vacio) -- no es una eleccion real del
    // usuario, asi que se trata igual que "sin tipo" y tambien cae al
    // hermano/lastBlockType en vez de ganarle.
    if (explicitType && explicitType !== 'paragraph') return explicitType;
    const blocks = currentDoc.blocks || [];
    // El boton "Agregar bloque" de abajo llama esto con afterId=null (no
    // apunta a ningun bloque real) -- sin este fallback nunca encuentra "el
    // de arriba" y siempre caia al default duro. El ultimo bloque del
    // documento ES el de arriba cuando se agrega al final.
    const sibling = blocks.find((b) => b.id === afterId) || blocks[blocks.length - 1];
    return sibling?.type || explicitType || lastBlockType;
  }

  function addFromCreatePanel(type, patch = {}) {
    if (type) setLastBlockType(type);
    const effectiveType = nextBlockType(ui.activeBlockId, type);
    const next = addScratchpadBlock(ui.activeBlockId, effectiveType, patch, { pageId: effectivePageId });
    // El panel queda abierto: agregar varios bloques seguidos sin reabrirlo
    // cada vez. Cada add apunta activeBlockId al recien creado, asi el
    // siguiente entra debajo. Se cierra con Escape o el boton X.
    patchUi({
      activeBlockId: next.id,
      slash: { blockId: null, query: '', index: 0 },
    });
    return next;
  }

  // Enfoca el bloque anterior/siguiente (dir -1/1) al tocar el limite del
  // bloque actual con las flechas. En listas entra por el ultimo item (si
  // viene de abajo) o el primero (si viene de arriba); en el resto, su unico
  // editable. Devuelve false si no hay bloque vecino enfocable (tipos sin
  // texto como imagen/tabla/tablero) -- ahi la flecha simplemente no hace nada.
  function focusAdjacentBlock(fromId, dir, caret) {
    const blocks = currentDoc.blocks || [];
    const index = blocks.findIndex(b => b.id === fromId);
    const target = blocks[index + dir];
    if (!target) return false;
    const root = paneRootRef.current?.querySelector(`[data-block-id="${target.id}"]`);
    if (!root) return false;
    let el;
    if (target.type === 'bullet' || target.type === 'todo') {
      const lines = root.querySelectorAll('[data-list-line]');
      el = caret === 'end' ? lines[lines.length - 1] : lines[0];
    } else {
      el = root.querySelector('.sp-editable, .sp-code-text');
    }
    if (!el) return false;
    el.focus();
    if (typeof el.setSelectionRange === 'function') {
      const pos = caret === 'end' ? el.value.length : 0;
      el.setSelectionRange(pos, pos);
    }
    return true;
  }

  // Extraidas de handleKeyDown para que el cabezal compartido (Scratchpad())
  // tambien pueda disparar Deshacer/Rehacer sobre ESTE panel (el que tiene
  // el foco) desde el menu Edit -- el historial es global pero el caret y el
  // scroll a restaurar son siempre locales al panel.
  function handleUndo() {
    if (!hayDeshacer()) return;
    const caret = captureCaret();
    applyHistory(deshacer(), caret);
  }

  function handleRedo() {
    if (!hayRehacer()) return;
    const caret = captureCaret();
    applyHistory(rehacer(), caret);
  }

  function handleKeyDown(e, block) {
    const mod = e.ctrlKey || e.metaKey;
    const key = String(e.key || '').toLowerCase();

    // Historial de Scratchpad. Siempre preventDefault, aunque no haya nada que deshacer: los textarea
    // son controlados por el doc, y dejar pasar el undo nativo del navegador
    // deja el DOM con un texto que el doc ya no tiene -- el siguiente input
    // guarda esa version fantasma y el contenido real se pierde sin retorno.
    if (mod && (key === 'z' || key === 'y')) {
      e.preventDefault();
      if (key === 'y' || e.shiftKey) handleRedo(); else handleUndo();
      return;
    }

    // Atajos tipo VS Code para manipular el bloque actual.
    if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      if (e.shiftKey) {
        const copy = handleDuplicateBlock(block.id);
        if (copy?.id) {
          moveScratchpadBlock(copy.id, e.key === 'ArrowUp' ? -1 : 1, { pageId: effectivePageId });
          focusBlock(copy.id);
        }
      } else {
        moveScratchpadBlock(block.id, e.key === 'ArrowUp' ? -1 : 1, { pageId: effectivePageId });
        focusBlock(block.id);
      }
      return;
    }
    if (mod && key === 'd' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      handleDuplicateBlock(block.id);
      return;
    }
    if (mod && e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete' || key === 'k')) {
      e.preventDefault();
      handleDeleteBlock(block.id);
      return;
    }
    if (mod && e.shiftKey && e.key === 'Enter') {
      e.preventDefault();
      insertBlockBefore(block.id, 'paragraph');
      return;
    }
    if (mod && e.key === 'Home') {
      e.preventDefault();
      focusEdgeBlock('start');
      return;
    }
    if (mod && e.key === 'End') {
      e.preventDefault();
      focusEdgeBlock('end');
      return;
    }

    if (e.key === 'Escape') {
      setSlash(null, '');
      return;
    }

    // Con el menu "/" abierto, las flechas mueven la seleccion resaltada del
    // menu -- tienen que ganarle al salto de bloque de abajo, porque el
    // cursor en un query corto casi siempre esta en un borde (atStart/atEnd)
    // y sin esto la flecha saltaba de bloque en vez de navegar el menu.
    if (ui.slash.blockId === block.id && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveSlash(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }

    // Flecha arriba en el inicio (o abajo en el final) de un bloque salta
    // al bloque vecino en vez de quedarse pegado en el tope -- sin esto,
    // pasar al bloque de al lado con teclado obligaba a hacer clic.
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const el = e.currentTarget;
      if (el && typeof el.selectionStart === 'number') {
        const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
        const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
        if (e.key === 'ArrowUp' && atStart && focusAdjacentBlock(block.id, -1, 'end')) { e.preventDefault(); return; }
        if (e.key === 'ArrowDown' && atEnd && focusAdjacentBlock(block.id, 1, 'start')) { e.preventDefault(); return; }
      }
    }

    // Ctrl/Cmd+Enter fuerza un bloque nuevo debajo, siempre paragraph sin
    // importar el tipo del bloque actual -- a diferencia de Enter solo, que
    // en listas/tareas/quotes sigue ese mismo tipo. Pero SI corta el texto en
    // el cursor, igual que Enter: si el cursor esta al inicio, todo el texto
    // se arrastra al bloque nuevo y el actual queda vacio, no un bloque vacio
    // sobrante arriba de una copia entera del texto.
    // Se chequea antes de "Enter && !shiftKey" porque Ctrl+Enter tambien
    // cumple esa condicion (shift no esta apretado).
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const el = e.currentTarget;
      const text = String(block.text || '');
      const cursor = Number.isFinite(el?.selectionStart) ? el.selectionStart : text.length;
      const before = text.slice(0, cursor);
      const after = text.slice(cursor);
      checkpointScratchpadUndo(effectivePageId);
      updateScratchpadBlock(block.id, { text: before }, effectivePageId);
      insertBlockAfter(block.id, 'paragraph', { text: after }, { skipUndo: true });
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();

      if (ui.slash.blockId === block.id) {
        const filtered = filterSlashCommands(SCRATCHPAD_COMMANDS, ui.slash.query);
        const picked = filtered[ui.slash.index]?.type ?? pickSlashCommand(SCRATCHPAD_COMMANDS, ui.slash.query);
        handleSlashPick(block.id, picked);
        return;
      }

      if (!block.text && ['bullet', 'todo', 'quote'].includes(block.type)) {
        handleTransformBlock(block.id, 'paragraph');
        return;
      }

      const el = e.currentTarget;
      const text = String(block.text || '');
      const cursor = Number.isFinite(el?.selectionStart) ? el.selectionStart : text.length;
      const before = text.slice(0, cursor);
      const after = text.slice(cursor);
      const nextType = ['bullet', 'todo', 'quote'].includes(block.type) ? block.type : 'paragraph';

      checkpointScratchpadUndo(effectivePageId);
      updateScratchpadBlock(block.id, { text: before }, effectivePageId);
      insertBlockAfter(block.id, nextType, { text: after }, { skipUndo: true });
      return;
    }

    if (e.key === 'Backspace' && !block.text && block.type !== 'mini_table' && block.type !== 'mini_kanban') {
      if ((currentDoc.blocks || []).length > 1) {
        e.preventDefault();
        handleDeleteBlock(block.id, 'end');
      }
    }
  }

  // Entrada desde el card "Conversación en Scratchpad" de la tab aiChat --
  // traspaso de un solo uso (signal en memoria, ver handoffs.js). Solo el
  // panel primario reacciona: es el unico que puede cambiar la nota activa
  // global sin pedirle permiso al secundario.
  useEffect(() => {
    if (!isPrimary) return;
    const payload = consumeHandoff(scratchpadChatHandoff);
    if (!payload) return;
    if (payload.pageId && payload.pageId !== currentDoc.activePageId) {
      handleSelectPage(payload.pageId);
    }
    handleChatWithNote();
  }, []);

  // Chat con la nota = split con Aurora Chat (la tab de verdad), no un mini
  // chat propio -- evita tener dos implementaciones de chat en paralelo.
  // Cada nota tiene su chat_id propio (mismo /db/chats que usa aiChat, se
  // crea la primera vez); activar esto solo cambia que chat_id esta mirando
  // Aurora Chat y abre el split. Toggle: si ya esta esta nota + aiChat en
  // split, un segundo click vuelve a la nota sola.
  async function handleChatWithNote() {
    let id = page.chatId || null;
    if (!id) {
      try {
        const chat = await postJSON('/db/chats', { nombre: page.title || 'Nota' });
        id = chat?.id ?? chat?.chat_id ?? null;
        if (id) updateScratchpadPage(page.id, { chatId: id });
      } catch { /* sin conexion, no hay chat que abrir */ }
      if (!id) return;
    }
    await cargarChats();
    chatActualId.value = id;

    const panes = splitPanes.value;
    const yaAbierto = splitMode.value
      && (panes.a === 'scratchpad' || panes.b === 'scratchpad')
      && (panes.a === 'aiChat' || panes.b === 'aiChat');
    if (yaAbierto) {
      unsplitTo(panes.a === 'scratchpad' ? 'a' : 'b');
      return;
    }
    const notaSlot = splitMode.value && panes.b === 'scratchpad' ? 'b' : 'a';
    const chatSlot = notaSlot === 'a' ? 'b' : 'a';
    setSplitPane(notaSlot, 'scratchpad');
    setSplitPane(chatSlot, 'aiChat');
    splitMode.value = true;
  }

  // Apertura desde Biblioteca: sólo navega a una nota ya perteneciente al
  // usuario. El explorador usa URIs aurora:// y Scratchpad conserva la lógica
  // de edición/persistencia en su propio repositorio. Solo el panel primario.
  useEffect(() => {
    if (!isPrimary) return;
    const payload = consumeHandoff(libraryResourceHandoff);
    if (!payload || payload.provider !== 'aurora' || payload.kind !== 'notes') return;
    if (currentDoc.pages.some(item => item.id === payload.id)) handleSelectPage(payload.id);
  }, []);

  useEffect(() => {
    if (ui.activeBlockId || !page.blocks[0]?.id) return;
    patchUi({ activeBlockId: page.blocks[0].id });
  }, [ui.activeBlockId, effectivePageId, page.blocks[0]?.id]);

  useEffect(() => {
    if (!isPrimary) return;
    globalThis.scratchpadAddBlock = (type, patch = {}) => addFromCreatePanel(type, patch);
    return () => { if (globalThis.scratchpadAddBlock) delete globalThis.scratchpadAddBlock; };
  }, [isPrimary, ui.activeBlockId, ui.createPanelOpen]);

  const activeBlockType = page.blocks.find(b => b.id === ui.activeBlockId)?.type;

  useEffect(() => {
    if (!ui.activeBlockId) return;
    const root = paneRootRef.current?.querySelector(`[data-block-id="${ui.activeBlockId}"]`);
    if (!root) return;
    const caret = pendingFocusCaretRef.current;
    pendingFocusCaretRef.current = 'start';
    // Modelo de filas: cada fila es un .sp-editable. 'end' enfoca la última
    // (Backspace que borró el bloque siguiente); el resto, la primera.
    const editables = root.querySelectorAll('.sp-editable, .sp-code-text');
    const el = caret === 'end'
      ? editables[editables.length - 1]
      : (editables[0] || root.querySelector('.sp-editable, .sp-code-text'));
    if (!el || document.activeElement === el) return;
    // preventScroll: al abrir una pagina, el bloque activo por default es
    // el primero -- si ademas es un bloque gigante (todo el texto pegado
    // sin dividir), poner el cursor al final arrastraba el scroll de toda
    // la pagina hasta el final de ese bloque en vez de dejarte arriba.
    el.focus({ preventScroll: true });
    const end = el.value?.length ?? 0;
    if (typeof el.setSelectionRange === 'function') el.setSelectionRange(end, end);
    // activeBlockType en las deps: transformar tipo (via "/" o menu tipo)
    // no cambia activeBlockId, pero si reemplaza el DOM node editable --
    // sin esto el efecto no volvia a correr y el foco se perdia.
  }, [ui.activeBlockId, activeBlockType, effectivePageId, page.blocks.length]);

  useEffect(() => {
    if (!isPrimary) return undefined;
    setViewActions([
      { id: 'sp-nueva', icon: '＋', title: 'Nueva pagina', onClick: handleCreatePage },
      { id: 'sp-copy', icon: '⧉', title: 'Copiar como Markdown', onClick: () => copiar(effectivePageId) },
      { id: 'sp-export', icon: '⬇', title: 'Exportar .md a user/exports/scratchpad', onClick: () => handleExportPage(page) },
      { id: 'sp-export-json', icon: '{}', title: 'Exportar .json (importable de vuelta)', onClick: () => handleExportPageJson(page) },
      { id: 'sp-save', icon: '💾', title: 'Guardar ahora', onClick: () => guardarAhora() },
      { id: 'sp-chat', icon: 'bot', title: 'Chat con esta nota (abre Aurora Chat al costado)', active: () => splitMode.value && (splitPanes.value.a === 'aiChat' || splitPanes.value.b === 'aiChat'), onClick: () => handleChatWithNote() },
    ]);
    return () => clearViewActions();
  }, [isPrimary, snapshot, saveStatus, effectivePageId]);

  const statsRaw = contarStats(page);
  const stats = {
    blocks: statsRaw?.bloques || 0,
    words: statsRaw?.palabras || 0,
    tokens: statsRaw?.tokens || 0,
    // Solo en explorer: NotesExplorer no limpia explorerStats al desmontar
    // (sale del arbol entero al volver a bloques, ni corre su cleanup), asi
    // que sin este chequeo quedaba un numero viejo pegado al volver a bloques.
    read: surface === 'explorer' ? explorerStats : null,
  };

  // La nav y el cabezal compartidos viven AFUERA de este panel (una sola
  // lista de notas y un unico cabezal para toda la app), pero varias de estas
  // acciones tienen que resetear/restaurar estado LOCAL de este panel
  // (ui.activeBlockId, scroll, caret) -- se exponen via ref en vez de estado
  // global mutable. Antes solo el panel primario se exponia (crear/borrar
  // notas siempre via primario, ver handleCreatePage); ahora el cabezal
  // unico tambien necesita llegar al panel secundario para las acciones que
  // operan "donde estoy" (pegar, vaciar, deshacer, bloque activo).
  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = {
      handleCreatePage, handleSelectPage, handleDuplicatePage, handleDeletePage,
      handlePasteDoc, handleClear, handleUndo, handleRedo,
      handleCopyBlock, handlePasteBlock, handleDuplicateBlock, handleDeleteBlock,
      focusNotebookBlock,
      toggleCreatePanel: () => patchUi({ createPanelOpen: !ui.createPanelOpen }),
    };
  });

  // Espeja hacia el cabezal compartido los dos pedacitos de estado LOCAL que
  // necesita para reflejar "el panel con foco": si hay un bloque activo (para
  // habilitar Copiar/Duplicar/Mover/Eliminar bloque en el menu Selection) y si
  // el panel de insertar esta abierto (para el check en "Insertar bloque").
  useEffect(() => {
    onPaneStateChange?.({ activeBlockId: ui.activeBlockId, createPanelOpen: ui.createPanelOpen });
  }, [ui.activeBlockId, ui.createPanelOpen]);

  // El panel secundario siempre espeja la misma nota que el primario (ver
  // comentario en ScratchpadPane) -- lo unico propio que le queda es
  // cerrarse.
  const paneExtra = !isPrimary && html`
    <${OrdenadoButton} variant="ghost" size="sm" iconOnly icon="close" title="Cerrar este panel" onClick=${onClosePane} />
  `;

  return html`
    <div
      ref=${paneRootRef}
      class=${`${isFocused ? ' is-focused' : ''}`}
      data-pane=${isPrimary ? 'a' : 'b'}
      onMouseDown=${() => onFocusPane?.()}
      onFocusIn=${() => onFocusPane?.()}
    >
      <${ScratchpadPaneShell}
        blocks=${currentDoc.blocks}
        createPanelOpen=${ui.createPanelOpen}
        stats=${stats}
        onToggleCreatePanel=${() => patchUi({ createPanelOpen: !ui.createPanelOpen })}
        onAddBlock=${(type) => addFromCreatePanel(type)}
        surface=${surface}
        onSurfaceChange=${changeSurface}
        explorerSlotId=${explorerSlotId}
        paneExtra=${paneExtra}
      >
        ${surface === 'blocks' && html`
          <${ScratchpadBlockEditor}
            blocks=${currentDoc.blocks}
            activeBlockId=${ui.activeBlockId}
            slash=${ui.slash}
            commands=${SCRATCHPAD_COMMANDS}
            onTextChange=${handleTextChange}
            onToggleTodo=${handleTodoToggle}
            onToggleOpen=${(id, open) => handleBlockPatch(id, { open })}
            onChildrenTextChange=${(id, childrenText) => handleBlockPatch(id, { childrenText })}
            onPatchBlock=${handleBlockPatch}
            onKeyDown=${handleKeyDown}
            onFocusBlock=${focusBlock}
            onSlashQuery=${(id, query) => setSlash(id, query)}
            onSlashPick=${handleSlashPick}
            onSlashHover=${hoverSlash}
            onAddBlock=${(afterId, type) => insertBlockAfter(afterId, nextBlockType(afterId, type))}
            onPasteImage=${handlePasteImage}
            onDeleteBlock=${handleDeleteBlock}
            onDuplicateBlock=${handleDuplicateBlock}
            onMoveBlock=${(id, dir, opts) => moveScratchpadBlock(id, dir, { ...opts, pageId: effectivePageId })}
            onTransformBlock=${handleTransformBlock}
            onTableRows=${(id, patch) => updateScratchpadTable(id, patch, effectivePageId)}
            onBoardColumns=${(id, patch) => updateScratchpadBoard(id, patch, effectivePageId)}
            onSaveBlock=${handleSaveBlock}
            onCopyBlock=${handleCopyBlock}
            onPasteBlock=${handlePasteBlock}
            onClearBlock=${handleClearBlock}
            onExpandBlock=${handleExpandBlock}
            onNormalizeBlock=${handleNormalizeBlock}
            onOpenCanvas=${handleOpenCanvas}
            onNotebookAdvance=${handleNotebookAdvance}
            onNotebookRunCell=${onNotebookRunCell}
            onNotebookRunFromHere=${onNotebookRunFromHere}
            onNotebookStop=${onNotebookStop}
            notebookBusy=${notebookState?.status === 'running' || notebookState?.status === 'stopping'}
            notebookStopping=${notebookState?.status === 'stopping'}
            notebookRunningBlockId=${notebookState?.runningBlockId || null}
            onSendToPrompts=${handleSendBlockToPrompts}
            onImproveBlock=${handleImproveBlock}
          />
        `}
        ${surface === 'explorer' && html`
          <${NotesExplorer}
            doc=${currentDoc}
            exportarPaginaMd=${exportarPaginaMd}
            escribirNota=${escribirNota}
            onOpenPage=${handleOpenPage}
            mode=${explorerMode}
            onModeChange=${setExplorerMode}
            onHeadingsChange=${setExplorerHeadings}
            onStatsChange=${setExplorerStats}
            restoreToken=${restoreToken}
            restoreTargetLine=${pendingHeadingRef.current}
            restoreFallbackScrollTop=${scrollPosRef.current.explorer || 0}
            toolbarSlotId=${explorerSlotId}
          />
        `}
        ${surface === 'files' && html`
          <${ScratchpadFileManager}
            root=${AF_ROOT}
            onOpenFile=${handleOpenWorkspaceFile}
          />
        `}
        ${surface === 'form' && html`
          <${ScratchpadFormView}
            blocks=${currentDoc.blocks}
            pageTitle=${page.title}
            onTextChange=${handleTextChange}
            onFocusBlock=${focusBlock}
          />
        `}
      </${ScratchpadPaneShell}>
    </div>
  `;
}

// --- Scratchpad (shell) -----------------------------------------------------
// Nav compartida (una sola lista de notas) + 1 o 2 ScratchpadPane. El panel
// primario sigue la pagina activa GLOBAL como siempre; el split interno solo
// agrega un panel B opcional que navega su propia pagina sin tocarla.
export default function Scratchpad() {
  const [saveStatus, setSaveStatus] = useState(getSaveStatus());
  const [snapshot, setSnapshot] = useState(getScratchpadDoc());
  const [navCollapsed, setNavCollapsed] = usePersistedState('scratchpad_nav_collapsed', true);
  const [noteQuery, setNoteQuery] = useState('');
  const [lastBlockType, setLastBlockType] = usePersistedState('scratchpad_last_block_type', 'paragraph');
  // Split interno de Scratchpad (distinto del split de modulos del footer):
  // persiste si seguia abierto. Los dos paneles SIEMPRE espejan la misma
  // nota (ver ScratchpadPane) -- no hay una "pagina del panel B" que
  // recordar por separado.
  const [splitOpen, setSplitOpen] = usePersistedState('scratchpad_split_v1', false);
  // Panel con el foco (donde esta el cursor): el cabezal unico (icono, titulo,
  // menu Files/Edit/Selection) siempre actua sobre este panel, no sobre uno
  // fijo -- ver ScratchpadHeader mas abajo. 'a' es el primario.
  const [focusedPane, setFocusedPane] = useState('a');
  // Espejo reactivo de un pedacito de estado LOCAL de cada panel (bloque
  // activo, panel de insertar abierto) -- los paneles viven afuera de este
  // componente y su estado no dispara un re-render aca por si solo; sin este
  // espejo el cabezal no se enteraria de que bloque esta activo en el panel
  // con foco para habilitar/deshabilitar Copiar/Duplicar/Mover/Eliminar.
  const [paneState, setPaneState] = useState({ a: {}, b: {} });
  const fileImportRef = useRef(null);
  const primaryApiRef = useRef({});
  const secondaryApiRef = useRef({});
  const notebookRunRef = useRef(null);
  const [notebookState, setNotebookState] = useState({ status: 'idle', pageId: null, runningBlockId: null, runId: null, current: 0, total: 0, lang: '' });
  const [notebookLastRunByPage, setNotebookLastRunByPage] = useState({});
  const currentDoc = snapshot || getScratchpadDoc();

  async function executeNotebookBlock(block, pageId, position, total, context) {
    if (!isNotebookExecutable(block) || context.cancelled) return { cancelled: !!context.cancelled };
    const lang = block.lang || 'text';
    setNotebookState({ status: 'running', pageId, runningBlockId: block.id, runId: null, current: position, total, lang });

    let result;
    if (lang === 'json') {
      const started = performance.now();
      try {
        const value = JSON.parse(block.text || '');
        result = {
          ok: true,
          code: 0,
          output: `JSON válido (${Array.isArray(value) ? `${value.length} elementos` : typeof value})`,
          duracion_ms: Math.round(performance.now() - started),
        };
      } catch (error) {
        result = {
          ok: false,
          code: 1,
          error: error?.message || String(error),
          duracion_ms: Math.round(performance.now() - started),
        };
      }
    } else {
      const runId = createNotebookRunId(block.id);
      context.runId = runId;
      setNotebookState({ status: 'running', pageId, runningBlockId: block.id, runId, current: position, total, lang });
      try {
        result = await postJSON('/runtime/code/run', {
          run_id: runId,
          lang: notebookRuntimeLang(lang),
          code: block.text || '',
          timeout: notebookTimeoutSec(block),
        });
      } catch (error) {
        // Un fallo HTTP/transporte no es un fallo del código de la celda: no
        // existe un resultado de ejecución confiable para persistir.
        result = { ok: false, unavailable: true, error: error?.message || String(error) };
      } finally {
        context.runId = null;
      }
    }

    // `busy` y `unavailable` significan que el runtime no llegó a producir
    // una ejecución confiable. No pisan la última salida ni contaminan el
    // historial o Run failed.
    if (result?.busy || result?.unavailable) return result;

    const execution = notebookExecution(block, result);
    const historyOutput = String(execution.output || '');
    const historyEntry = {
      ...execution,
      output: historyOutput.slice(0, 4000),
      stdout: '',
      stderr: '',
      error: '',
      truncated: execution.truncated || historyOutput.length > 4000,
    };
    const latestDoc = getScratchpadDoc();
    const latestPage = (latestDoc.pages || []).find(item => item.id === pageId);
    const latestBlock = (latestPage?.blocks || []).find(item => item.id === block.id);
    const currentHistory = Array.isArray(latestBlock?.executionHistory)
      ? latestBlock.executionHistory
      : (Array.isArray(block.executionHistory) ? block.executionHistory : []);
    const executionHistory = [...currentHistory, historyEntry].slice(-8);
    updateScratchpadBlockOnPage(pageId, block.id, { execution, executionHistory });
    return result || {};
  }

  async function runNotebookQueue(blocks, pageId) {
    if (notebookRunRef.current || !blocks.length) return;
    const queue = blocks.map(block => ({
      ...block,
      execution: block.execution ? { ...block.execution } : null,
    }));
    const latestDoc = getScratchpadDoc();
    const sourcePage = (latestDoc.pages || []).find(page => page.id === pageId);
    const context = {
      cancelled: false,
      runId: null,
      stopOnError: !!sourcePage?.stopOnError,
      stoppedOnError: false,
      stoppedBusy: false,
      stoppedUnavailable: false,
      startedAt: performance.now(),
      summary: { total: queue.length, completed: 0, ok: 0, failed: 0, cancelled: 0, timedOut: 0, busy: 0, unavailable: 0 },
    };
    notebookRunRef.current = context;
    try {
      for (let index = 0; index < queue.length; index += 1) {
        if (context.cancelled) break;
        const result = await executeNotebookBlock(queue[index], pageId, index + 1, queue.length, context);
        if (result?.busy) {
          context.summary.busy += 1;
          context.stoppedBusy = true;
          Toast.show('Runner ocupado. La celda no se ejecutó; podés reintentar en un momento.', 'warning');
          break;
        }
        if (result?.unavailable) {
          context.summary.unavailable += 1;
          context.stoppedUnavailable = true;
          Toast.show(`Runner no disponible. Se conservó la última salida${result.error ? ` · ${result.error}` : ''}`, 'warning');
          break;
        }
        context.summary.completed += 1;
        if (result?.cancelled) context.summary.cancelled += 1;
        else if (result?.timed_out || result?.timedOut) context.summary.timedOut += 1;
        else if (result?.ok) context.summary.ok += 1;
        else context.summary.failed += 1;
        const failed = !result?.ok && !result?.cancelled;
        if (context.stopOnError && failed) context.stoppedOnError = true;
        if (context.cancelled || result?.cancelled || context.stoppedOnError) break;
      }
    } finally {
      if (notebookRunRef.current === context) {
        notebookRunRef.current = null;
        const lastRun = {
          ...context.summary,
          stoppedOnError: context.stoppedOnError,
          stoppedBusy: context.stoppedBusy,
          stoppedUnavailable: context.stoppedUnavailable,
          durationMs: Math.max(0, Math.round(performance.now() - context.startedAt)),
          ranAt: Date.now(),
        };
        setNotebookLastRunByPage(previous => ({ ...previous, [pageId]: lastRun }));
        setNotebookState({ status: 'idle', pageId: null, runningBlockId: null, runId: null, current: 0, total: 0, lang: '' });
      }
    }
  }

  function handleNotebookRunCell(block) {
    if (!isNotebookExecutable(block) || notebookRunRef.current) return Promise.resolve();
    return runNotebookQueue([block], currentDoc.activePageId);
  }

  function handleNotebookRunAll() {
    const queue = (currentDoc.blocks || []).filter(isNotebookExecutable);
    return runNotebookQueue(queue, currentDoc.activePageId);
  }

  function handleNotebookRunStale() {
    const queue = (currentDoc.blocks || []).filter(isNotebookStale);
    return runNotebookQueue(queue, currentDoc.activePageId);
  }

  function handleNotebookRunFailed() {
    const queue = (currentDoc.blocks || []).filter(isNotebookFailed);
    return runNotebookQueue(queue, currentDoc.activePageId);
  }

  function notebookQueueFrom(blockId, mode = 'from') {
    const blocks = currentDoc.blocks || [];
    const anchorIndex = blocks.findIndex(block => block.id === blockId);
    if (anchorIndex < 0) return [];
    if (mode === 'above') return blocks.slice(0, anchorIndex + 1).filter(isNotebookExecutable);
    return blocks.slice(anchorIndex).filter(isNotebookExecutable);
  }

  function handleNotebookRunFromHere(block) {
    if (!block?.id || notebookRunRef.current) return Promise.resolve();
    return runNotebookQueue(notebookQueueFrom(block.id, 'from'), currentDoc.activePageId);
  }

  function handleNotebookRunAbove(block) {
    if (!block?.id || notebookRunRef.current) return Promise.resolve();
    return runNotebookQueue(notebookQueueFrom(block.id, 'above'), currentDoc.activePageId);
  }

  function handleNotebookRunBelow(block) {
    return handleNotebookRunFromHere(block);
  }

  function clearNotebookOutputs(pageId, blocks) {
    for (const block of blocks || []) {
      if (block.type === 'code' && block.execution) updateScratchpadBlock(block.id, { execution: null }, pageId);
    }
  }

  function handleNotebookRestartRunAll() {
    if (notebookRunRef.current) return Promise.resolve();
    const pageId = currentDoc.activePageId;
    const blocks = currentDoc.blocks || [];
    clearNotebookOutputs(pageId, blocks);
    const queue = blocks.filter(isNotebookExecutable).map(block => ({ ...block, execution: null }));
    return runNotebookQueue(queue, pageId);
  }

  async function handleNotebookStop() {
    const context = notebookRunRef.current;
    if (!context) return;
    context.cancelled = true;
    setNotebookState(prev => ({ ...prev, status: 'stopping' }));
    const runId = context.runId;
    if (!runId) return;
    try {
      await postJSON('/runtime/code/cancel', { run_id: runId });
    } catch (error) {
      Toast.show(`No se pudo detener la ejecución: ${error?.message || error}`, 'error');
    }
  }

  function handleNotebookClearOutputs() {
    if (notebookRunRef.current) return;
    clearNotebookOutputs(currentDoc.activePageId, currentDoc.blocks || []);
  }

  function handleNotebookClearHistory() {
    if (notebookRunRef.current) return;
    const pageId = currentDoc.activePageId;
    for (const block of currentDoc.blocks || []) {
      if (block.type === 'code' && Array.isArray(block.executionHistory) && block.executionHistory.length) {
        updateScratchpadBlock(block.id, { executionHistory: [] }, pageId);
      }
    }
  }

  useEffect(() => () => {
    const context = notebookRunRef.current;
    if (!context) return;
    context.cancelled = true;
    if (context.runId) postJSON('/runtime/code/cancel', { run_id: context.runId }, { keepalive: true }).catch(() => {});
  }, []);

  useEffect(() => {
    const onNotebookShortcut = (event) => {
      const mod = event.ctrlKey || event.metaKey;
      const stopShortcut = mod && !event.shiftKey && !event.altKey && (event.key === '.' || event.code === 'Period');
      const runningContext = notebookRunRef.current;
      if (stopShortcut && runningContext && !runningContext.cancelled) {
        event.preventDefault();
        void handleNotebookStop();
        return;
      }
      if (event.key !== 'Enter' || !mod || !event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (!notebookRunRef.current) void handleNotebookRunAll();
    };
    globalThis.addEventListener('keydown', onNotebookShortcut);
    return () => globalThis.removeEventListener('keydown', onNotebookShortcut);
  });

  useEffect(() => {
    if (!splitOpen) setFocusedPane('a');
  }, [splitOpen]);

  useEffect(() => {
    ensureScratchpadDoc()
      .then(() => setSnapshot(getScratchpadDoc()))
      .catch(() => setSnapshot(getScratchpadDoc()));

    const offStatus = onSaveStatus(setSaveStatus);
    const offDoc = subscribeSignal(doc, () => setSnapshot(getScratchpadDoc()));

    return () => {
      offStatus?.();
      offDoc?.();
    };
  }, []);

  async function importFilesToDatabase(fileList) {
    const selected = Array.from(fileList || []).filter(f => /\.(md|json)$/i.test(f.name));
    if (!selected.length) { Toast.show('No se seleccionaron archivos .md o .json', 'warning'); return; }
    let imported = 0;
    for (const file of selected) {
      if (/\.json$/i.test(file.name)) {
        importarPaginaJson(await file.text());
        imported += 1;
        continue;
      }
      const relative = file.webkitRelativePath || file.name;
      const sourceId = `imported/${String(relative).replace(/[\\]+/g, '/')}`;
      await escribirNota(sourceId, await file.text());
      imported += 1;
    }
    Toast.show(`${imported} archivo(s) importado(s) a tus Notas`, 'success');
  }

  function handleImportFilesChange(e) {
    importFilesToDatabase(e.target.files).finally(() => { e.target.value = ''; });
  }

  function toggleSplit() {
    setSplitOpen(open => !open);
  }

  const page = pageFromDoc(currentDoc);
  const query = String(noteQuery || '').trim().toLowerCase();
  const visiblePages = query
    ? currentDoc.pages.filter(p => (p.title || 'Untitled').toLowerCase().includes(query))
    : currentDoc.pages;

  // El cabezal unico siempre representa al panel CON FOCO -- si el split
  // esta cerrado solo existe 'a'. Los dos paneles muestran SIEMPRE la misma
  // pagina (focusedPageObj/focusedPageId no varian con el foco, a diferencia
  // de focusedApiRef/focusedBlock: cada panel si tiene su propio cursor).
  const isFocusB = splitOpen && focusedPane === 'b';
  const focusedPageObj = page;
  const focusedPageId = currentDoc.activePageId;
  const focusedApiRef = isFocusB ? secondaryApiRef : primaryApiRef;
  const focusedPaneState = (isFocusB ? paneState.b : paneState.a) || {};
  const focusedBlock = focusedPaneState.activeBlockId
    ? page.blocks.find(b => b.id === focusedPaneState.activeBlockId) || null
    : null;
  const focusedBlockIndex = focusedBlock ? page.blocks.findIndex(b => b.id === focusedBlock.id) : -1;
  const notebookExecutableCount = page.blocks.filter(isNotebookExecutable).length;
  const notebookStaleCount = page.blocks.filter(isNotebookStale).length;
  const notebookFailedCount = page.blocks.filter(isNotebookFailed).length;
  const notebookOutputCount = page.blocks.filter(block => block.type === 'code' && !!block.execution).length;
  const notebookHistoryCount = page.blocks.reduce((total, block) => total + (block.type === 'code' && Array.isArray(block.executionHistory) ? block.executionHistory.length : 0), 0);
  const hasActiveExecutable = isNotebookExecutable(focusedBlock);

  function handleNotebookNavigate(predicate, label) {
    const blocks = page.blocks || [];
    if (!blocks.length) return;
    const start = focusedBlockIndex >= 0 ? focusedBlockIndex : -1;
    let target = null;
    for (let step = 1; step <= blocks.length; step += 1) {
      const candidate = blocks[(start + step + blocks.length) % blocks.length];
      if (predicate(candidate)) {
        target = candidate;
        break;
      }
    }
    if (!target) {
      Toast.show(`No hay celdas ${label}`, 'info');
      return;
    }
    focusedApiRef.current?.focusNotebookBlock?.(target.id);
  }

  const handleNotebookNextStale = () => handleNotebookNavigate(isNotebookStale, 'pendientes');
  const handleNotebookNextFailed = () => handleNotebookNavigate(isNotebookFailed, 'con error');

  return html`
    <div class="">
      <section class="">
        <${ScratchpadWorkspaceNav}
          page=${page}
          pages=${currentDoc.pages}
          activePageId=${currentDoc.activePageId}
          blocks=${currentDoc.blocks}
          surface="blocks"
          onSurfaceChange=${() => {}}
          mdHeadings=${[]}
          collapsed=${navCollapsed}
          query=${noteQuery}
          storageOk=${isScratchpadOnline()}
          statusLabel=${(STATUS_LABEL[saveStatus] || STATUS_LABEL.idle).text}
          createPanelOpen=${false}
          onToggle=${() => setNavCollapsed(v => !v)}
          root=${AF_ROOT}
          onQuery=${setNoteQuery}
          onAddBlock=${() => {}}
          onCreatePage=${() => primaryApiRef.current.handleCreatePage?.()}
          onSelectPage=${(id) => primaryApiRef.current.handleSelectPage?.(id)}
          onDuplicatePage=${(id) => primaryApiRef.current.handleDuplicatePage?.(id)}
          onDeletePage=${(id) => primaryApiRef.current.handleDeletePage?.(id)}
          onPageIcon=${(id, icon) => updateScratchpadPage(id, { icon })}
          onToggleCreatePanel=${() => {}}
          onSave=${guardarAhora}
          onPaste=${() => primaryApiRef.current.handlePasteDoc?.()}
          onCopy=${() => copiar()}
          quickAccessOrder=${currentDoc.quickAccessOrder}
          onReorderQuickAccess=${(order) => setQuickAccessOrder(order)}
          visiblePages=${visiblePages}
        />
        <div class="">
          <input ref=${fileImportRef} type="file" accept=".md,text/markdown,.json,application/json" multiple style="display:none" onChange=${handleImportFilesChange} />
          <${ScratchpadHeader}
            page=${focusedPageObj}
            onTitleInput=${(title) => setScratchpadPage({ title }, focusedPageId)}
            onDescriptionInput=${(description) => setScratchpadPage({ description }, focusedPageId)}
            onPageIcon=${(id, icon) => updateScratchpadPage(id, { icon })}
            createPanelOpen=${!!focusedPaneState.createPanelOpen}
            onToggleCreatePanel=${() => focusedApiRef.current.toggleCreatePanel?.()}
            storageOk=${isScratchpadOnline()}
            onSave=${guardarAhora}
            onImport=${() => fileImportRef.current?.click()}
            onExport=${() => handleExportPage(focusedPageObj)}
            onExportJson=${() => handleExportPageJson(focusedPageObj)}
            onPaste=${() => focusedApiRef.current.handlePasteDoc?.()}
            onCopy=${() => copiar(focusedPageId)}
            onClear=${() => focusedApiRef.current.handleClear?.()}
            onUndo=${() => focusedApiRef.current.handleUndo?.()}
            canUndo=${hayDeshacer()}
            onRedo=${() => focusedApiRef.current.handleRedo?.()}
            canRedo=${hayRehacer()}
            splitOpen=${splitOpen}
            onToggleSplit=${toggleSplit}
            onCreatePage=${() => primaryApiRef.current.handleCreatePage?.()}
            onDuplicatePage=${() => primaryApiRef.current.handleDuplicatePage?.(focusedPageId)}
            onDeletePage=${() => primaryApiRef.current.handleDeletePage?.(focusedPageId)}
            onCopyActiveBlock=${focusedBlock ? () => focusedApiRef.current.handleCopyBlock?.(focusedBlock, focusedBlockIndex) : null}
            onPasteActiveBlock=${focusedBlock ? () => focusedApiRef.current.handlePasteBlock?.(focusedBlock) : null}
            onDuplicateActiveBlock=${focusedBlock ? () => focusedApiRef.current.handleDuplicateBlock?.(focusedBlock.id) : null}
            onMoveActiveBlockUp=${focusedBlock ? () => moveScratchpadBlock(focusedBlock.id, -1, { pageId: focusedPageId }) : null}
            onMoveActiveBlockDown=${focusedBlock ? () => moveScratchpadBlock(focusedBlock.id, 1, { pageId: focusedPageId }) : null}
            onDeleteActiveBlock=${focusedBlock ? () => focusedApiRef.current.handleDeleteBlock?.(focusedBlock.id) : null}
          />
          ${(notebookExecutableCount || notebookOutputCount || notebookState.status === 'running' || notebookState.status === 'stopping') && html`
            <${ScratchpadNotebookToolbar}
              executableCount=${notebookExecutableCount}
              staleCount=${notebookStaleCount}
              failedCount=${notebookFailedCount}
              outputCount=${notebookOutputCount}
              historyCount=${notebookHistoryCount}
              hasActiveExecutable=${hasActiveExecutable}
              state=${notebookState}
              currentPageId=${page.id}
              runningPageTitle=${(currentDoc.pages || []).find(item => item.id === notebookState.pageId)?.title || ''}
              lastRun=${notebookLastRunByPage[page.id] || null}
              stopOnError=${!!page.stopOnError}
              onStopOnErrorChange=${() => updateScratchpadPage(page.id, { stopOnError: !page.stopOnError })}
              onRunAll=${handleNotebookRunAll}
              onRunStale=${handleNotebookRunStale}
              onRunFailed=${handleNotebookRunFailed}
              onNextStale=${handleNotebookNextStale}
              onNextFailed=${handleNotebookNextFailed}
              onRunAbove=${() => handleNotebookRunAbove(focusedBlock)}
              onRunBelow=${() => handleNotebookRunBelow(focusedBlock)}
              onRestartRunAll=${handleNotebookRestartRunAll}
              onStop=${handleNotebookStop}
              onClearOutputs=${handleNotebookClearOutputs}
              onClearHistory=${handleNotebookClearHistory}
            />
          `}
          <div class="" data-split=${splitOpen ? 'on' : 'off'}>
            <${ScratchpadPane}
              key="pane-a"
              isPrimary=${true}
              snapshot=${snapshot}
              saveStatus=${saveStatus}
              lastBlockType=${lastBlockType}
              setLastBlockType=${setLastBlockType}
              apiRef=${primaryApiRef}
              onPaneStateChange=${(next) => setPaneState(prev => ({ ...prev, a: next }))}
              onFocusPane=${() => setFocusedPane('a')}
              isFocused=${splitOpen && focusedPane === 'a'}
              notebookState=${notebookState}
              onNotebookRunCell=${handleNotebookRunCell}
              onNotebookRunFromHere=${handleNotebookRunFromHere}
              onNotebookStop=${handleNotebookStop}
            />
            ${splitOpen && html`
              <div class="" aria-hidden="true"></div>
              <${ScratchpadPane}
                key="pane-b"
                isPrimary=${false}
                snapshot=${snapshot}
                saveStatus=${saveStatus}
                lastBlockType=${lastBlockType}
                setLastBlockType=${setLastBlockType}
                onClosePane=${() => setSplitOpen(false)}
                apiRef=${secondaryApiRef}
                onPaneStateChange=${(next) => setPaneState(prev => ({ ...prev, b: next }))}
                onFocusPane=${() => setFocusedPane('b')}
                isFocused=${focusedPane === 'b'}
                notebookState=${notebookState}
                onNotebookRunCell=${handleNotebookRunCell}
                onNotebookRunFromHere=${handleNotebookRunFromHere}
                onNotebookStop=${handleNotebookStop}
              />
            `}
          </div>
        </div>
      </section>
    </div>
  `;
}

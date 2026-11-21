import { signal } from '../../../../store.js';
import { BASE, hdrs } from '../../../../components/shared/api.js';

export const canvasDoc     = signal('');
export const canvasVisible = signal(false);
export const canvasSource  = signal(null);

function linkedScratchpadSource(source) {
  return source?.view === 'scratchpad'
    && typeof source.pageId === 'string' && source.pageId
    && typeof source.blockId === 'string' && source.blockId;
}

async function readLinkedScratchpadBlock(source) {
  if (!linkedScratchpadSource(source)) return null;
  try {
    const response = await fetch(`${BASE}/db/scratchpad/doc`, { headers: hdrs() });
    if (!response.ok) return null;
    const document = await response.json();
    const page = Array.isArray(document?.pages)
      ? document.pages.find(item => item?.id === source.pageId)
      : null;
    const block = Array.isArray(page?.blocks)
      ? page.blocks.find(item => item?.id === source.blockId)
      : null;
    return typeof block?.text === 'string' ? block.text : null;
  } catch { return null; }
}

export async function cargarCanvas() {
  try {
    const [docRes, sourceRes] = await Promise.all([
      fetch(`${BASE}/db/ajustes/local_canvas`, { headers: hdrs() }),
      fetch(`${BASE}/db/ajustes/local_canvas_source`, { headers: hdrs() }),
    ]);
    let storedDoc = '';
    if (docRes.ok) {
      const d = await docRes.json();
      storedDoc = typeof d?.valor === 'string' ? d.valor : '';
    }
    if (sourceRes.ok) {
      const d = await sourceRes.json();
      const raw = d?.valor ?? null;
      if (!raw) {
        canvasSource.value = null;
      } else {
        try { canvasSource.value = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { canvasSource.value = null; }
      }
    }
    // Un canvas vinculado no tiene una segunda fuente de verdad: restauramos
    // desde el bloque de Scratchpad antes de usar la copia local. Así un reload
    // no puede escribir un snapshot viejo sobre la nota en el effect de la UI.
    const linkedText = await readLinkedScratchpadBlock(canvasSource.value);
    canvasDoc.value = linkedText ?? storedDoc;
  } catch {}
}

let _persistTimer = null;
let _persistSourceTimer = null;
function persistirCanvas() {
  clearTimeout(_persistTimer);
  _persistTimer = setTimeout(() => {
    fetch(`${BASE}/db/ajustes/local_canvas`, {
      method: 'PUT',
      headers: hdrs(),
      body: JSON.stringify({ valor: canvasDoc.value }),
    }).catch(() => {});
  }, 600);
}

function persistirCanvasSource() {
  clearTimeout(_persistSourceTimer);
  _persistSourceTimer = setTimeout(() => {
    fetch(`${BASE}/db/ajustes/local_canvas_source`, {
      method: 'PUT',
      headers: hdrs(),
      body: JSON.stringify({ valor: canvasSource.value ? JSON.stringify(canvasSource.value) : null }),
    }).catch(() => {});
  }, 250);
}

export function setCanvasSource(source) {
  canvasSource.value = source || null;
  persistirCanvasSource();
  return canvasSource.value;
}

export function clearCanvasSource() {
  return setCanvasSource(null);
}

// El schema de function-calling CANVAS_TOOLS se eliminó: el canvas ahora se
// expone como acción semántica (registerAIView id:'canvas' en ai-chat.js), que
// alcanza tanto a la IA local como a la de la nube vía view_invoke. La IA local
// además puede seguir usando la hub-action 'canvas_write' (handleHubAction).
export function canvasWrite(content, mode = 'write') {
  if (mode === 'clear') {
    canvasDoc.value = '';
  } else if (mode === 'append') {
    canvasDoc.value = canvasDoc.value ? canvasDoc.value + '\n' + content : content;
  } else {
    canvasDoc.value = content || '';
  }
  persistirCanvas();
  if (canvasDoc.value) canvasVisible.value = true;
}

export function toggleCanvas() {
  canvasVisible.value = !canvasVisible.value;
}

export function handleHubAction(name, args, respond) {
  if (name === 'canvas_write') {
    canvasWrite(args.content || '', args.mode || 'write');
    respond(`ok: canvas actualizado (${(canvasDoc.value || '').length} chars)`);
    return true;
  }
  respond(`Error: hub tool "${name}" no soportada en Aurora v2`);
  return false;
}

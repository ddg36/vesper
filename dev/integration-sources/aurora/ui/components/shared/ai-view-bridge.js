
import { onEvento, idDeSesion } from './eventos-ws.js';
import { postJSON } from './api.js';
import { activeTab, splitMode, splitPanes, splitFocus, surfaceKind, extContext } from '../../store.js';
import { describeAIViews, invokeAIView } from './ai-view-actions.js';
import {
  VIEW_TABS, waitForAIView, describeDuoCompanionView, invokeDuoCompanionAIView,
} from './view-action-dispatch.js';

function matchesSemanticTarget(target = {}) {
  if (!target || typeof target !== 'object') return true;
  // sessionId es la identidad universal (eventos_ws.py) -- si el pedido la
  // trae, decide sola: no depende de la extensión de Chrome como el resto
  // de estos campos, así que también corre dentro del webview de VS Code.
  if (target.sessionId) return target.sessionId === idDeSesion();
  const context = extContext.value || {};
  if (target.browserInstanceId && target.browserInstanceId !== context.browserInstanceId) return false;
  if (target.surfaceInstanceId && target.surfaceInstanceId !== context.surfaceInstanceId) return false;
  if (target.windowId != null && Number(target.windowId) !== Number(context.windowId)) return false;
  if (target.surface && target.surface !== surfaceKind) return false;
  return true;
}

async function handleRequest({ reqId, op, view, action, args, mount = true, target = null } = {}) {
  if (!matchesSemanticTarget(target)) return;
  let result;
  try {
    if (op === 'describe') {
      if (view) await waitForAIView(view);
      result = { ok: true, operation: op, result: describeAIViews(view) };
    } else if (op === 'invoke') {
      if (mount === false) {
        const current = describeAIViews(view);
        // ai_view_request se emite a todas las superficies Aurora del usuario.
        // Para mount=false sólo debe contestar la instancia que YA tiene la
        // vista activa. Responder "view_not_mounted" desde otra superficie
        // crea una carrera: ese error puede llegar antes que la respuesta
        // válida de la pestaña donde UI Studio sí está montado.
        if (!current?.active) return;
        result = await invokeAIView({ view, action, args, requestId: reqId });
      } else {
        await waitForAIView(view);
        result = await invokeAIView({ view, action, args, requestId: reqId });
      }
    } else if (op === 'duo_describe') {
      result = { ok: true, operation: op, result: await describeDuoCompanionView() };
    } else if (op === 'duo_invoke') {
      result = await invokeDuoCompanionAIView({ action, args, requestId: reqId });
    } else {
      result = { ok: false, error: `Operación AI view desconocida: ${op}` };
    }
  } catch (error) {
    result = { ok: false, requestId: reqId, view, action, error: error?.message || String(error) };
  }
  await postJSON('/tools/view/action/answer', { reqId, result }).catch(error => {
    console.error('[ai-view-bridge] no se pudo responder', error);
  });
}

async function handleCurrentNoteRequest({ reqId } = {}) {
  const panes = splitPanes.value || {};
  const split = splitMode.value === true;
  const scratchpadSlot = split
    ? (panes.a === 'scratchpad' ? 'a' : panes.b === 'scratchpad' ? 'b' : null)
    : null;
  const visible = split ? !!scratchpadSlot : activeTab.value === 'scratchpad';
  const context = extContext.value || {};
  const result = {
    surface: surfaceKind,
    surfaceInstanceId: context.surfaceInstanceId || null,
    browserInstanceId: context.browserInstanceId || null,
    windowId: Number.isInteger(context.windowId) ? context.windowId : null,
    activeTab: activeTab.value,
    split,
    scratchpadSlot,
    focused: visible && (!split || splitFocus.value === scratchpadSlot),
    scratchpad_visible: visible,
    note_id: null,
    title: null,
    blocks: 0,
    saveStatus: null,
  };

  if (visible) {
    try {
      // Import dinámico: consultar la nota actual NO debe montar Scratchpad ni
      // cambiar la navegación. Si ya está visible, esta es la misma instancia
      // de módulo y por tanto refleja también cambios locales aún no renderizados.
      const notas = await import('../../modules/scratchpad/scripts/notas.js');
      const state = await notas.ensureScratchpadDoc();
      const page = (state?.pages || []).find(item => item.id === state.activePageId) || state?.pages?.[0] || null;
      if (page) {
        result.note_id = page.id;
        result.title = page.title || 'Untitled';
        result.blocks = Array.isArray(page.blocks) ? page.blocks.length : 0;
      }
      result.saveStatus = notas.getSaveStatus?.() || null;
    } catch (error) {
      result.error = error?.message || String(error);
    }
  }

  await postJSON('/tools/notes/current/answer', { reqId, result }).catch(error => {
    console.error('[ai-view-bridge] no se pudo responder current note', error);
  });
}

onEvento('ai_view_request', handleRequest);
onEvento('aurora_notes_current_request', handleCurrentNoteRequest);

globalThis.__auroraViewBridge = {
  waitForView: waitForAIView,
  describeDuoCompanion: describeDuoCompanionView,
  invokeDuoCompanion: invokeDuoCompanionAIView,
  routes: { ...VIEW_TABS },
};

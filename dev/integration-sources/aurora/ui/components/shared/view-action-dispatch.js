import { setTab, splitMode, splitPanes, setSplitPane } from '../../store.js';
import { describeAIViews, invokeAIView } from './ai-view-actions.js';

export const VIEW_TABS = Object.freeze({
  aurora: 'aurora',
  toolkit: 'toolkit',
  canvas: 'aiChat',
  suno: 'aiChat',
  scratchpad: 'scratchpad',
  // md-reader se fusiono dentro de notas (surface 'explorer') -- el tab
  // aparte ya no existe, pero se mantiene la clave por si algo todavia pide
  // la vista 'md-reader' por nombre, ahora redirige al tab correcto.
  'md-reader': 'scratchpad',
  captura: 'captura',
  webnavigator: 'navigator',
  navigator: 'navigator',
  editor: 'editor',
  llmcloud: 'llmcloud',
  grid: 'aurora',
  inicio: 'inicio',
  productividad: 'productividad',
  library: 'library',
  prompts: 'prompts',
  wiki: 'wiki',
  stats: 'stats',
  comfyui: 'comfyui',
  chain: 'chain',
  stylecatalog: 'stylecatalog',
  'ui-studio': 'labs',
  ajustes: 'ajustes',
  detective: 'detective',
  terminal: 'terminal',
  assistant: 'aiChat',
});

export function waitForAIView(view, timeoutMs = 8000) {
  const current = describeAIViews(view);
  if (current?.active) return Promise.resolve(current);

  return new Promise((resolve, reject) => {
    let timer;
    const finish = () => {
      const entry = describeAIViews(view);
      if (!entry?.active) return;
      clearTimeout(timer);
      window.removeEventListener('aurora:ai-view-registry', finish);
      resolve(entry);
    };
    const fail = message => {
      clearTimeout(timer);
      window.removeEventListener('aurora:ai-view-registry', finish);
      reject(new Error(message));
    };

    const tab = VIEW_TABS[view];
    if (!tab) {
      fail(`No existe ruta semántica para la vista ${view}`);
      return;
    }

    window.addEventListener('aurora:ai-view-registry', finish);
    timer = setTimeout(() => fail(`La vista ${view} no publicó acciones en ${timeoutMs / 1000}s`), timeoutMs);
    // En modo split montamos la vista en el panel que no es el chat, así el
    // split no se colapsa cuando la IA opera el módulo compañero.
    if (splitMode.value && (splitPanes.value.a === 'aiChat' || splitPanes.value.b === 'aiChat')) {
      setSplitPane(splitPanes.value.a === 'aiChat' ? 'b' : 'a', tab);
    } else {
      setTab(tab);
    }
    queueMicrotask(finish);
  });
}

export async function invokeMountedAIView({ view, action, args = {}, requestId, timeoutMs } = {}) {
  await waitForAIView(view, timeoutMs);
  return invokeAIView({ view, action, args, requestId });
}

// El compañero de Duo no es una ruta de navegación: es estrictamente el otro
// panel del split que contiene AIChat. Mantener esta resolución aquí evita que
// los callers repliquen la lógica (y, sobre todo, que una IA use Duo para
// apuntar a una vista distinta de la que el usuario dejó al lado del chat).
export function getDuoCompanionView() {
  if (!splitMode.value) return null;
  const { a, b } = splitPanes.value || {};
  if (a === 'aiChat' && b && b !== 'aiChat') return b;
  if (b === 'aiChat' && a && a !== 'aiChat') return a;
  return null;
}

export async function describeDuoCompanionView() {
  const view = getDuoCompanionView();
  if (!view) throw new Error('No hay un módulo compañero de AIChat en modo Duo.');
  await waitForAIView(view);
  const description = describeAIViews(view);
  if (!description?.active) throw new Error(`El módulo compañero ${view} no está disponible.`);
  return description;
}

export async function invokeDuoCompanionAIView({ action, args = {}, requestId, timeoutMs } = {}) {
  const view = getDuoCompanionView();
  if (!view) throw new Error('No hay un módulo compañero de AIChat en modo Duo.');
  await waitForAIView(view, timeoutMs);
  return invokeAIView({ view, action, args, requestId });
}

import { activeTab, extContext, surfaceKind, tabSessionKey } from '../../../store.js';
import { bgRequest } from '../../../components/shared/ext-bridge.js';

// El tab activo ya no usa sessionStorage: la fuente de verdad es la DB
// (store.js hidrata antes del render; el path per-ventana de abajo, vía
// bgRequest, también pega a /db/ajustes). Estas quedan como no-op por compat.
function readMirror() { return null; }
function writeMirror() {}

function usableContext(context) {
  if (!context || typeof context !== 'object') return null;
  if (context.surfaceInstanceId || Number.isInteger(context.windowId)) return context;
  return null;
}

function contextToken(context) {
  return [
    context.surface || surfaceKind,
    context.browserInstanceId || 'browser',
    context.windowId ?? 'window',
    context.surfaceInstanceId || 'surface',
  ].join(':');
}

export async function restaurarTab() {
  return readMirror();
}

export function iniciarPersistenciaUI(isValidTab = () => true) {
  let ultimaTab = activeTab.value;
  let revision = 0;
  let restoring = false;
  let changedBeforeIdentity = false;
  let activeScope = null;
  const params = new URLSearchParams(globalThis.location?.search || '');
  const preferCurrent = params.has('tab') || (surfaceKind === 'newtab' && params.get('fresh') === '1');

  writeMirror(ultimaTab);

  const saveScoped = (context, tab) => {
    const usable = usableContext(context);
    if (!usable) return Promise.resolve(null);
    return bgRequest({ type: 'AURORA_UI_VIEW_SET', tab }).catch(() => null);
  };

  const syncContext = async (context) => {
    const usable = usableContext(context);
    if (!usable) return;
    const scope = contextToken(usable);
    if (scope === activeScope) return;
    activeScope = scope;
    const startRevision = revision;

    if (preferCurrent || changedBeforeIdentity) {
      changedBeforeIdentity = false;
      await saveScoped(usable, activeTab.value);
      return;
    }

    const restored = await bgRequest({ type: 'AURORA_UI_VIEW_GET' }).catch(() => null);
    if (activeScope !== scope) return;
    if (revision !== startRevision) {
      await saveScoped(usable, activeTab.value);
      return;
    }
    if (restored?.ok && restored.tab && isValidTab(restored.tab)) {
      restoring = true;
      ultimaTab = restored.tab;
      writeMirror(restored.tab);
      if (activeTab.value !== restored.tab) activeTab.value = restored.tab;
      restoring = false;
      return;
    }
    await saveScoped(usable, activeTab.value);
  };

  const offTab = activeTab.subscribe(tab => {
    if (tab === ultimaTab) return;
    ultimaTab = tab;
    writeMirror(tab);
    if (restoring) return;
    revision += 1;
    const context = usableContext(extContext.value);
    if (!context) {
      changedBeforeIdentity = true;
      return;
    }
    saveScoped(context, tab);
  });

  const offContext = extContext.subscribe(context => {
    syncContext(context).catch(() => {});
  });

  return () => {
    offTab?.();
    offContext?.();
  };
}

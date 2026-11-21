
const { h } = globalThis.preact;

const { useState, useEffect, useLayoutEffect, useErrorBoundary } = globalThis.preactHooks;

import { activeTab, setTab, theme, themeMode, background, hud, extContext,
  navegarAtras, navegarAdelante,
  splitMode, splitPanes, splitFocus, splitRatio, setSplitFocus, setSplitPane, closeSplitPane, unsplitTo, setSplitRatio } from './store.js';
import { commandFeatures } from './modules/ajustes/scripts/features.js';

import { cargarTema } from './modules/ajustes/scripts/tema.js';

import { aplicarTema } from './components/themes/manager.js';

import { THEMES } from './components/themes/index.js?v=v11-precious-no-sheen';

import { BACKGROUND_LOADERS } from './components/themes/backgrounds/loaders.js?v=v68-no-moon-halo';

import { HUD_LOADERS } from './components/themes/hud/loaders.js?v=v9-assistant-presence-1';

import { Footer } from './modules/footer/view/footer.js?v=v3-idea-inbox';

import { clearViewActions } from './modules/footer/scripts/registry.js';

import { AgentEye } from './components/agent-eye/index.js';

import { AvatarVoiceOverlay } from './components/ai-chat/avatar-presence.js?v=v3-avatar-mood';

import { iniciarTemaAuto } from './components/themes/tema-hora.js';

import { TABS } from './modules/navbar/scripts/nav-tabs.js';

import { CommandPalette } from './modules/navbar/view/command-palette.js';

import { restaurarTab, iniciarPersistenciaUI } from './modules/navbar/scripts/sesion-ui.js';

import { NavBar, UserSwitcherMount, NotifMount } from './modules/navbar/view/NavBar.js';

import { Icon } from './components/Icon.js';
import { PaneChrome, SplitDivider } from './components/split/split-panes.js';

import './components/shared/ai-view-actions.js';
import './components/shared/ai-view-bridge.js';

const MODULE_LOADERS = {

inicio:       () => import('./modules/inicio/view/inicio.js?v=v43-confirm-dialog'),

aurora:       () => import('./modules/aurora/view/aurora.js?v=v34-mcp-request-workbench'),

productividad: () => import('./modules/productividad/view/productividad.js?v=v4-ai-view'),

aiChat:         () => import('./modules/ai-chat/view/ai-chat.js?v=v49-system-md-save'),

terminal:      () => import('./modules/terminal/view/terminal.js?v=v19-confirm-dialog'),


grid:         () => import('./modules/grid/view/grid.js?v=v1-grid-manager'),

prompts:      () => import('./modules/prompts/view/prompts.js?v=v9-confirm-dialog'),

wiki:         () => import('./modules/wiki/view/wiki.js?v=v11-aurora-workspace'),

scratchpad:   () => import('./modules/scratchpad/view/scratchpad.js?v=v194-notebook-execution-nav'),

library:      () => import('./modules/library/view/library.js?v=v9-markdown-import'),

'md-reader':  () => import('./modules/md-reader/view/md-reader.js?v=v12-aurora-workspace'),

editor:       () => import('./modules/editor/view/editor.js?v=v7-aurora-workspace'),

stats:        () => import('./modules/stats/view/stats.js?v=v9-ai-view'),

captura:      () => import('./modules/captura/view/captura.js?v=v17-main-scroll'),

toolkit:      () => import('./modules/toolkit/view/toolkit.js?v=v8-surface-convergence-1'),

chain:        () => import('./modules/chain/view/chain.js?v=v9-ai-view'),

detective:    () => import('./modules/detective-tokens/view/detective.js?v=v9-ai-view'),

navigator:    () => import('./modules/navigator/view/navigator.js?v=v2-agente-merge'),

// El viejo tab "webnavigator" (navegación agéntica) se fusionó dentro de
// navigator: el cajón "Agente" trae objetivo + ejecución + eventos + evidencia.
webnavigator: () => import('./modules/navigator/view/navigator.js?v=v2-agente-merge'),

stylecatalog: () => import('./modules/stylecatalog/view/stylecatalog.js?v=v6-scan-components'),

vtuber2d:     () => import('./modules/vtuber2d/index.js?v=v1-direct-mount'),

'suno-integration': () => import('./modules/suno-integration/view/index.js?v=v1-direct-mount'),

music:        () => import('./modules/music/index.js?v=v1-direct-mount'),

'aurora-uml-studio': () => import('./modules/aurora-uml-studio/view/aurora-uml-studio.js?v=v1-direct-mount'),

'aurora-pdf': () => import('./modules/aurora-pdf/view/aurora-pdf.js?v=v1-direct-mount'),

'ui-studio': () => import('./modules/ui-studio/view/ui-studio-tab.js?v=v1-direct-mount'),

comfyui:      () => import('./modules/comfyui/view/comfyui.js?v=v2-flex-fill'),

ajustes:      () => import('./modules/ajustes/view/ajustes.js?v=v18-confirm-dialog'),

};

function pickComponent(mod) {

if (typeof mod === 'function') return mod;

if (mod && mod.default) return mod.default;

return Object.values(mod || {}).find(v => typeof v === 'function') || null;

}

const MODULE_CACHE = new Map();

function cachedModule(tabId) {
  return MODULE_CACHE.get(tabId)?.component || null;
}

function loadModule(tabId) {
  const current = MODULE_CACHE.get(tabId);
  if (current?.component) return Promise.resolve(current.component);
  if (current?.promise) return current.promise;
  const loader = MODULE_LOADERS[tabId];
  if (!loader) return Promise.reject(new Error('Módulo no implementado: ' + tabId));
  const promise = loader()
    .then(mod => {
      const component = pickComponent(mod);
      if (!component) throw new Error('El módulo no exporta componente Preact');
      MODULE_CACHE.set(tabId, { component });
      return component;
    })
    .catch(error => {
      MODULE_CACHE.delete(tabId);
      throw error;
    });
  MODULE_CACHE.set(tabId, { promise });
  return promise;
}

async function resolveOverlay(loaders, id, mode) {
  if (!id || id === 'none') return null;
  const loader = loaders[id];
  if (!loader) return null;
  const mod = await loader(mode);
  return pickComponent(mod);
}

function Background() {
  const [Comp, setComp] = useState(null);
  const [mode, setMode] = useState(themeMode.value);

  useEffect(() => {
    let request = 0;
    let alive = true;
    const load = async () => {
      const current = ++request;
      try {
        const next = await resolveOverlay(BACKGROUND_LOADERS, background.value, themeMode.value);
        if (alive && current === request) setComp(() => next);
      } catch (err) {
        if (alive && current === request) {
          console.error('[Aurora] background load failed', background.value, err);
          setComp(null);
        }
      }
    };
    load();
    const offBg = background.subscribe(load);
    const offMode = themeMode.subscribe(value => setMode(value));
    return () => { alive = false; request++; offBg(); offMode(); };
  }, []);

  return Comp ? h(Comp, { mode }) : null;
}

function Hud() {
  const [Comp, setComp] = useState(null);
  let mode = themeMode.value;

  useEffect(() => {
    let request = 0;
    let alive = true;
    const load = async () => {
      const current = ++request;
      mode = themeMode.value;
      try {
        const next = await resolveOverlay(HUD_LOADERS, hud.value, mode);
        if (alive && current === request) setComp(() => next);
      } catch (err) {
        if (alive && current === request) {
          console.error('[Aurora] HUD load failed', hud.value, err);
          setComp(null);
        }
      }
    };
    load();
    const offHud = hud.subscribe(load);
    const offMode = themeMode.subscribe(load);
    return () => { alive = false; request++; offHud(); offMode(); };
  }, []);

  return Comp ? h(Comp, { mode }) : null;
}

function ModuleView({ tabId }) {
const initial = cachedModule(tabId);
const [Mod, setMod] = useState(() => initial);
const [err, setErr] = useState(null);
const [crash, resetCrash] = useErrorBoundary(e => console.error('[Aurora] module render crashed', tabId, e));

useLayoutEffect(() => {
  let alive = true;
  clearViewActions();
  setErr(null);
  const ready = cachedModule(tabId);
  setMod(() => ready);
  if (ready) return () => { alive = false; };

  loadModule(tabId)
    .then(component => { if (alive) setMod(() => component); })
    .catch(e => {
      if (!alive) return;
      console.error('[Aurora] module load failed', tabId, e);
      // Un tab sin loader (ej. uno que se sacó del router) no es un error de
      // red/import real — es sessionStorage apuntando a algo que ya no existe.
      // Mandar a Inicio en vez de dejar al usuario en una pantalla muerta.
      if (!MODULE_LOADERS[tabId]) { setTab('inicio'); return; }
      setErr('Error cargando "' + tabId + '": ' + (e?.message || String(e)));
    });
  return () => { alive = false; };
}, [tabId]);

if (crash) {

return h('div', { class: 'p-8 text-center opacity-60 whitespace-pre-wrap' },
  h('div', null, 'Este módulo tuvo un error y se detuvo: ' + (crash?.message || String(crash))),
  h('button', {
    class: 'mt-3 px-3 py-1.5 rounded border border-white/20 text-sm cursor-pointer',
    onClick: resetCrash,
  }, 'Reintentar'),
);

}

if (err) {

return h('div', { class: 'p-8 text-center opacity-60 whitespace-pre-wrap' }, err);

}

if (!Mod) return h('div', { class: 'aurora-view-loading', role: 'status', 'aria-live': 'polite' },
  h('span', { class: 'aurora-view-loading-mark' }, h(Icon, { name: 'aurora', size: 16 })),
  h('span', null, 'Abriendo ', TABS.find(item => item.id === tabId)?.label || tabId, '…'),
);

return h(Mod, {});

}

// Módulos que necesitan sobrevivir el cambio de pestaña (sesiones de LLM
// embebidas, iframes con estado que no se puede reconstruir gratis) pasan
// por acá en vez de por ModuleView: quedan montados con display:none en
// vez de desmontarse, y reciben `active` para poder estacionar sus propios
// paneles/tools/foco de la extensión mientras no están a la vista.
function PersistentModuleView({ tabId, active, enabled = true, paneSlot = null, onPaneFocus }) {
  const [visited, setVisited] = useState(active);
  const [Mod, setMod] = useState(() => cachedModule(tabId));
  const [err, setErr] = useState(null);
  const [crash, resetCrash] = useErrorBoundary(e => console.error(`[Aurora] ${tabId} render crashed`, e));
  const shouldMount = enabled && (visited || active);

  useLayoutEffect(() => {
    if (active) setVisited(true);
  }, [active]);

  useLayoutEffect(() => {
    if (!shouldMount || Mod || err) return;
    let alive = true;
    loadModule(tabId)
      .then(component => { if (alive) setMod(() => component); })
      .catch(e => {
        if (!alive) return;
        console.error(`[Aurora] persistent ${tabId} load failed`, e);
        setErr(`Error cargando "${tabId}": ` + (e?.message || String(e)));
      });
    return () => { alive = false; };
  }, [shouldMount, Mod, err]);

  if (!shouldMount) return null;
  const frame = splitPaneFrame(active ? paneSlot : null);
  return h(
    'section',
    {
      ...frame,
      class: `flex-1 min-w-0 min-h-0 flex flex-col${frame ? ' au-split-pane-frame' : ''}`,
      style: active ? undefined : { display: 'none' },
      'aria-hidden': active ? 'false' : 'true',
      onMouseDownCapture: onPaneFocus,
    },
    crash
      ? h('div', { class: 'p-8 text-center opacity-60 whitespace-pre-wrap' },
          h('div', null, `${tabId} tuvo un error y se detuvo: ` + (crash?.message || String(crash))),
          h('button', {
            class: 'mt-3 px-3 py-1.5 rounded border border-white/20 text-sm cursor-pointer',
            onClick: resetCrash,
          }, 'Reintentar'),
        )
      : err
        ? h('div', { class: 'p-8 text-center opacity-60 whitespace-pre-wrap' }, err)
        : Mod
          ? h(Mod, { active })
          : h('div', { class: 'aurora-view-loading', role: 'status' }, `Abriendo ${tabId}…`),
  );
}

// comfyui embebe la SPA de ComfyUI en un iframe: desmontarla al cambiar de tab
// mataba el socket, el preview de una generación en curso y forzaba recargar
// toda la SPA al volver. Queda montada con display:none.
const PERSISTENT_TABS = ['aiChat', 'terminal', 'navigator', 'comfyui', 'music', 'ui-studio'];

function isRoutableTab(tabId) {
  return Boolean(tabId && MODULE_LOADERS[tabId]);
}

function sanitizeShellUiState() {
  if (!isRoutableTab(activeTab.value)) activeTab.value = 'inicio';

  const current = splitPanes.value;
  const next = {
    a: isRoutableTab(current?.a) ? current.a : null,
    b: isRoutableTab(current?.b) ? current.b : null,
  };
  if (next.a !== current?.a || next.b !== current?.b) splitPanes.value = next;
  if (splitMode.value && !next.a && !next.b) splitMode.value = false;
}

// Split view: cada panel es una celda de grid fija (columna 1 o 3, la 2 es
// el divisor). gridStyleForSlot ubica cualquier elemento en su celda sin
// moverlo en el árbol -- así un módulo persistente (aiChat/terminal) nunca
// cambia de padre y no se remonta al entrar/salir de un panel.
function gridStyleForSlot(slot) {
  if (!slot) return undefined;
  return { gridColumn: slot === 'a' ? '1' : '3', gridRow: '1', minWidth: 0, minHeight: 0 };
}

// Plantilla de panel de split: props que meten cualquier módulo dentro de la
// caja de contención .au-split-pane-frame (posición, recorte, franja del
// header, columna por slot -- todo vive en el CSS). Cualquier vista montada en
// un panel pasa por acá, así no hay que arreglar módulo por módulo.
function splitPaneFrame(slot) {
  return slot ? { 'data-slot': slot, class: 'au-split-pane-frame' } : null;
}

function paneSlotFor(tabId, panes) {
  if (panes.a === tabId) return 'a';
  if (panes.b === tabId) return 'b';
  return null;
}

function PaneModuleView({ slot, tabId, onFocus }) {
  if (!tabId || !isRoutableTab(tabId) || PERSISTENT_TABS.includes(tabId)) return null;
  return h('div', {
    key: `pane-${slot}-${tabId}`,
    ...splitPaneFrame(slot),
    class: 'au-split-pane-frame flex flex-col',
    // Fallback de scroll para vistas largas sin scroller interno propio (Ajustes,
    // ToolPage). El frame recorta en X; acá abrimos Y. Módulos con scroll propio
    // ocupan 100% y este queda inactivo (scrollHeight===clientHeight).
    style: { overflowY: 'auto', overscrollBehavior: 'contain', scrollbarGutter: 'stable' },
    onMouseDownCapture: () => onFocus(slot),
  },
    h(ModuleView, { key: tabId, tabId }),
  );
}

function ExtensionRequirementGate() {
  const [features, setFeatures] = useState(commandFeatures.value);
  const [extension, setExtension] = useState(extContext.value);
  const [safeMode, setSafeMode] = useState(false);

  useEffect(() => commandFeatures.subscribe(setFeatures), []);
  useEffect(() => extContext.subscribe(value => {
    setExtension(value);
    if (value) setSafeMode(false);
  }), []);

  if (!features.extensionRequired || extension || safeMode) return null;
  return h('div', { class: 'command-center-extension-gate', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'extension-gate-title' },
    h('div', { class: 'command-center-extension-gate-card' },
      h('span', { class: 'command-center-extension-gate-mark' }, h(Icon, { name: 'package', size: 21 })),
      h('h2', { id: 'extension-gate-title' }, 'Esperando Aurora Bridge'),
      h('p', null, 'El Centro de mando requiere que la extensión esté conectada para iniciar esta sesión.'),
      h('div', { class: 'command-center-extension-gate-status' }, h('i'), 'Buscando extensión…'),
      h('button', { type: 'button', onClick: () => setSafeMode(true) }, 'Entrar en modo seguro esta vez'),
    ),
  );
}

export function App() {

// La DB se hidrata antes del primer render. Filtramos aquí cualquier tab o
// panel perteneciente a otro shell para que Aurora estable jamás llegue a
// montar Labs ni siquiera durante un frame transitorio.
sanitizeShellUiState();

const [tab, setLocalTab] = useState(activeTab.value);
const [bgId, setBgId] = useState(background.value);
const [hudId, setHudId] = useState(hud.value);
const [split, setSplit] = useState(splitMode.value);
const [panes, setPanes] = useState(splitPanes.value);
const [focusSlot, setFocusSlot] = useState(splitFocus.value);
const [ratio, setRatio] = useState(splitRatio.value);

// Botones 4 y 5 del raton = atras / adelante, como en el navegador. El
// sidepanel no tiene barra de navegacion propia, asi que sin esto Chrome se
// los come sin hacer nada. Se escucha en captura y se cancela el default para
// que no dispare ademas el back del navegador anfitrion.
useEffect(() => {
  const onAux = (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    if (e.type !== 'pointerdown') return;
    if (e.button === 3) navegarAtras();
    else navegarAdelante();
  };
  const opts = { capture: true };
  document.addEventListener('pointerdown', onAux, opts);
  document.addEventListener('mousedown', onAux, opts);
  document.addEventListener('auxclick', onAux, opts);
  return () => {
    document.removeEventListener('pointerdown', onAux, opts);
    document.removeEventListener('mousedown', onAux, opts);
    document.removeEventListener('auxclick', onAux, opts);
  };
}, []);

useLayoutEffect(() => {
  const root = document.documentElement;
  root.dataset.auroraShell = 'aurora';
  root.dataset.auroraSceneOccluded = '0';
  root.dataset.auroraSceneSurface = tab === 'terminal' ? 'terminal' : 'app';
  root.dataset.auroraActiveTab = tab;
  return () => {
    delete root.dataset.auroraShell;
    delete root.dataset.auroraSceneOccluded;
    delete root.dataset.auroraSceneSurface;
    delete root.dataset.auroraActiveTab;
  };
}, [tab]);

useEffect(() => {

cargarTema()
  .then(() => iniciarTemaAuto())
  .catch(err => console.warn('[Aurora v2] cargarTema failed', err));

const urlTab = new URLSearchParams(location.search).get('tab');
if (urlTab && isRoutableTab(urlTab)) {
  if (urlTab !== activeTab.value) activeTab.value = urlTab;
} else {
  restaurarTab().then(t => {
    if (isRoutableTab(t) && t !== activeTab.value) activeTab.value = t;
  }).catch(() => {});
}

const unsubPersist = iniciarPersistenciaUI(isRoutableTab);
const unsubTab = activeTab.subscribe(t => setLocalTab(t));
const unsubBg = background.subscribe(setBgId);
const unsubHud = hud.subscribe(setHudId);
const unsubSplit = splitMode.subscribe(setSplit);
const unsubPanes = splitPanes.subscribe(setPanes);
const unsubFocus = splitFocus.subscribe(setFocusSlot);
const unsubRatio = splitRatio.subscribe(setRatio);
return () => { unsubPersist(); unsubTab(); unsubBg(); unsubHud(); unsubSplit(); unsubPanes(); unsubFocus(); unsubRatio(); };

}, []);

useEffect(() => {
const applyCurrentTheme = () => {
  const found = THEMES.find(x => x.id === theme.value) || THEMES[0];
  aplicarTema(found);
};

applyCurrentTheme();
const offTheme = theme.subscribe(applyCurrentTheme);
const offMode = themeMode.subscribe(applyCurrentTheme);
return () => { offTheme(); offMode(); };

}, []);

return h(

'div',

{ class: 'aurora-app relative h-screen overflow-hidden' },

h('div', { class: 'aurora-bg-layer fixed inset-0 z-0 pointer-events-none overflow-hidden', 'data-bg': bgId }, h(Background, {})),

h('div', { class: 'aurora-hud-layer fixed inset-0 z-20 pointer-events-none overflow-hidden', 'data-hud': hudId }, h(Hud, {})),

h(

'div',

{ class: 'aurora-ui-shell relative z-10 flex flex-row h-screen min-h-0' },

h(
  'div',
  { class: 'aurora-workspace flex-1 min-w-0 min-h-0 flex flex-col' },

  h(
    'main',
    {
      class: split
        ? 'aurora-main aurora-main-split flex-1 min-w-0 min-h-0'
        : 'aurora-main flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col',
      style: split ? { gridTemplateColumns: `${ratio}fr 4px ${1 - ratio}fr` } : undefined,
    },
    ...PERSISTENT_TABS.map(tabId => h(PersistentModuleView, {
      key: `persistent-${tabId}`,
      tabId,
      active: split ? (panes.a === tabId || panes.b === tabId) : tab === tabId,
      enabled: tabId === 'aiChat' ? (split ? true : tab !== 'inicio') : true,
      paneSlot: split ? paneSlotFor(tabId, panes) : null,
      onPaneFocus: split ? () => setSplitFocus(paneSlotFor(tabId, panes)) : undefined,
    })),
    !split && !PERSISTENT_TABS.includes(tab) ? h(ModuleView, { key: tab, tabId: tab }) : null,
    split ? h(PaneModuleView, { slot: 'a', tabId: panes.a, onFocus: setSplitFocus }) : null,
    split ? h(PaneModuleView, { slot: 'b', tabId: panes.b, onFocus: setSplitFocus }) : null,
    split ? h(SplitDivider, { onRatioChange: setSplitRatio }) : null,
    split ? h(PaneChrome, {
      key: 'chrome-a', slot: 'a', tabId: panes.a, otherTabId: panes.b, focused: focusSlot === 'a',
      onFocus: setSplitFocus, onClose: closeSplitPane, onUnsplit: unsplitTo, onPick: setSplitPane,
      style: gridStyleForSlot('a'),
    }) : null,
    split ? h(PaneChrome, {
      key: 'chrome-b', slot: 'b', tabId: panes.b, otherTabId: panes.a, focused: focusSlot === 'b',
      onFocus: setSplitFocus, onClose: closeSplitPane, onUnsplit: unsplitTo, onPick: setSplitPane,
      style: gridStyleForSlot('b'),
    }) : null,
  ),

  h('div', { class: 'flex-shrink-0' }, h(Footer, {})),
),

h('div', { class: 'flex-shrink-0' }, h(NavBar, { tab, split, panes, focusSlot })),

),

h(CommandPalette, {}),

h(UserSwitcherMount, {}),

h(NotifMount, {}),

h(AgentEye, {}),

h(AvatarVoiceOverlay, {}),

h(ExtensionRequirementGate, {}),

);

}

export default App;

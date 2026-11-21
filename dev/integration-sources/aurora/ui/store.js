export const { signal, computed } = globalThis.preactSignals;

import { getJSON, putJSON } from './components/shared/api.js';
import { scopeUIKey, workspaceId } from './components/shared/workspace-scope.js';

const params = new URLSearchParams(globalThis.location?.search || '');
if (workspaceId && globalThis.document) document.title = `Aurora · ${params.get('workspaceName') || workspaceId}`;
export const surfaceKind = ['newtab', 'sidepanel', 'vscode'].includes(params.get('surface'))
  ? params.get('surface')
  : 'standalone';

// Compat: algún import viejo todavía pide tabSessionKey. Ya no se usa storage
// del navegador para el tab -- la fuente de verdad es la DB de Aurora (abajo).
export const tabSessionKey = scopeUIKey(`aurora_ui_tab_${surfaceKind}`);

// El tab arranca en 'inicio'; hidratarEstadoUIdesdeDB() (llamado desde boot,
// antes del primer render) lo trae de la DB.
export const activeTab   = signal('inicio');
export const theme       = signal('violet');
export const themeMode   = signal('dark');
export const background  = signal('void');
export const hud         = signal('none');
export const auroraOnline = signal(false);
export const user        = signal(null);

export const extContext  = signal(null);

// Nombre legible de la sesión de chat activa ("DeepSeek", "Tab · ChatGPT") --
// lo alimenta ai-chat.js (ya calcula esto como cloudAiLabel para su propia
// UI). Vive acá, no en ai-chat.js, para que eventos-ws.js pueda leerlo sin
// importar un módulo de vista específico -- así el picker de sesiones puede
// mostrar "DeepSeek" en vez de "Aurora" para todos por igual.
export const activeSessionLabel = signal('');

export const isOnline    = computed(() => auroraOnline.value);
export const enExtension = computed(() => extContext.value !== null);

export function setTab(tab) { activeTab.value = tab; }
export function setTheme(t) { theme.value = t; }
export function setThemeMode(m) { themeMode.value = m === 'light' ? 'light' : 'dark'; }
export function setBackground(b) { background.value = b; }
export function setHud(h) { hud.value = h; }
export function setExtContext(ctx) { extContext.value = ctx; }

// --- Split view (dos módulos lado a lado en el mismo sidepanel) ---
export const splitMode  = signal(false);
export const splitPanes = signal({ a: null, b: null });
export const splitFocus = signal('a');
export const splitRatio = signal(0.5);

// --- Persistencia del estado de UI (tab activo + layout split) en la DB ---
// Antes vivía en sessionStorage, que un hard reload, un ?_r= o un reload de la
// extensión vacían: la última tab y las 2 pestañas del split se perdían. La DB
// de Aurora es la única fuente de verdad; nada depende de la memoria de Chrome.
// hidratarEstadoUIdesdeDB() lo llama boot.js ANTES del primer render.
const DB_UI_KEY = scopeUIKey(`aurora_ui_state_${surfaceKind}`);
let _uiHidratado = false;
let _dbSaveTimer = null;

function guardarEstadoUIenDB() {
  if (!_uiHidratado) return;
  clearTimeout(_dbSaveTimer);
  _dbSaveTimer = setTimeout(() => {
    putJSON(`/db/ajustes/${DB_UI_KEY}`, {
      valor: JSON.stringify({
        tab: activeTab.value,
        split: {
          on: splitMode.value, a: splitPanes.value.a, b: splitPanes.value.b,
          focus: splitFocus.value, ratio: splitRatio.value,
        },
      }),
    }).catch(() => {});
  }, 400);
}

export async function hidratarEstadoUIdesdeDB() {
  if (_uiHidratado) return;
  // ?fresh=1 en newtab: arranque limpio deliberado, no restaurar.
  if (surfaceKind === 'newtab' && params.get('fresh') === '1') { _uiHidratado = true; return; }
  try {
    const data = await getJSON(`/db/ajustes/${DB_UI_KEY}`);
    const raw = data?.valor ?? data?.value ?? null;
    const st = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (st && typeof st === 'object') {
      // DIAG: "Aurora se actualizó sola" -> qué tab/split se re-hidrata al bootear.
      try { console.warn('[aurora-ui] hidratando estado desde DB', { tab: st.tab, split: st.split }); } catch (_) {}
      if (typeof st.tab === 'string' && st.tab) activeTab.value = st.tab;
      const s = st.split;
      if (s && typeof s === 'object') {
        splitPanes.value = { a: s.a || null, b: s.b || null };
        splitFocus.value = s.focus === 'b' ? 'b' : 'a';
        if (Number.isFinite(s.ratio)) splitRatio.value = Math.min(0.82, Math.max(0.18, s.ratio));
        splitMode.value = !!s.on && !!s.a && !!s.b;
      }
    }
  } catch {}
  _uiHidratado = true;
}

// --- Historial de navegacion (botones 4 y 5 del raton) ---
// Cuelga de los MISMOS triggers que ya persisten el estado: subscribe de
// signal empuja al cambiar, no hay polling ni watcher corriendo. Colgarlo de
// setTab no alcanzaba: en modo split la barra llama setSplitPane y nunca pasa
// por setTab, y sesion-ui/app.js escriben activeTab.value directo al
// restaurar. Por eso la entrada es el estado de navegacion COMPLETO (tab +
// split), no solo el tab: asi atras/adelante tambien funcionan en split.
const NAV_LIMIT = 50;
let _navAtras = [];
let _navAdelante = [];
let _navActual = null;
let _navAplicando = false;

function navSnapshot() {
  return {
    tab: activeTab.value,
    on: splitMode.value,
    a: splitPanes.value.a,
    b: splitPanes.value.b,
    focus: splitFocus.value,
  };
}

// El foco entre paneles se restaura, pero NO crea entrada: alternar de panel
// es como cambiar de ventana, no navegar.
function navClave(s) {
  return s ? `${s.tab}|${s.on ? 1 : 0}|${s.a || ''}|${s.b || ''}` : '';
}

function registrarNav() {
  const snap = navSnapshot();
  if (!_uiHidratado || _navAplicando || navClave(snap) === navClave(_navActual)) {
    _navActual = snap;
    return;
  }
  if (_navActual) {
    _navAtras.push(_navActual);
    if (_navAtras.length > NAV_LIMIT) _navAtras.shift();
    _navAdelante = [];
  }
  _navActual = snap;
}

function aplicarNav(snap) {
  _navAplicando = true;
  try {
    splitPanes.value = { a: snap.a || null, b: snap.b || null };
    splitFocus.value = snap.focus === 'b' ? 'b' : 'a';
    splitMode.value = !!snap.on && !!snap.a && !!snap.b;
    activeTab.value = snap.tab;
    _navActual = navSnapshot();
  } finally {
    _navAplicando = false;
  }
}

export function hayNavAtras() { return _navAtras.length > 0; }
export function hayNavAdelante() { return _navAdelante.length > 0; }

export function navegarAtras() {
  const prev = _navAtras.pop();
  if (!prev) return false;
  _navAdelante.push(_navActual || navSnapshot());
  if (_navAdelante.length > NAV_LIMIT) _navAdelante.shift();
  aplicarNav(prev);
  return true;
}

export function navegarAdelante() {
  const next = _navAdelante.pop();
  if (!next) return false;
  _navAtras.push(_navActual || navSnapshot());
  if (_navAtras.length > NAV_LIMIT) _navAtras.shift();
  aplicarNav(next);
  return true;
}

const alCambiarUI = () => { registrarNav(); guardarEstadoUIenDB(); };
activeTab.subscribe(alCambiarUI);
splitMode.subscribe(alCambiarUI);
splitPanes.subscribe(alCambiarUI);
splitFocus.subscribe(alCambiarUI);
splitRatio.subscribe(guardarEstadoUIenDB);

export function setSplitRatio(r) {
  if (!Number.isFinite(r)) return;
  splitRatio.value = Math.min(0.82, Math.max(0.18, r));
}

export function setSplitFocus(slot) { splitFocus.value = slot === 'b' ? 'b' : 'a'; }

// Un mismo tabId no puede vivir en los dos paneles a la vez: un módulo
// persistente (aiChat/terminal) solo tiene una instancia montada, y uno
// normal duplicado podría pisarse si internamente usa signals globales.
export function setSplitPane(slot, tabId) {
  const other = slot === 'a' ? 'b' : 'a';
  const next = { ...splitPanes.value, [slot]: tabId };
  if (tabId && next[other] === tabId) next[other] = null;
  splitPanes.value = next;
  setSplitFocus(slot);
}

// Cierra un panel: vuelve al selector vacío. Si el otro panel también está
// vacío no tiene sentido seguir en split, se sale solo.
export function closeSplitPane(slot) {
  const other = slot === 'a' ? 'b' : 'a';
  setSplitPane(slot, null);
  if (!splitPanes.value[other]) { splitMode.value = false; return; }
  setSplitFocus(other);
}

// Sale de split y el panel indicado pasa a ser la vista única.
export function unsplitTo(slot) {
  const tabId = splitPanes.value[slot];
  splitMode.value = false;
  splitPanes.value = { a: null, b: null };
  if (tabId) setTab(tabId);
}

export function toggleSplitMode() {
  if (splitMode.value) { unsplitTo(splitFocus.value); return; }
  splitPanes.value = { a: activeTab.value, b: null };
  splitFocus.value = 'a';
  splitMode.value = true;
}

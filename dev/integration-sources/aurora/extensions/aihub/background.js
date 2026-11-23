// importScripts() en MV3 solo admite URLs "nuevas" durante el install
// inicial del service worker. Un cache-buster que cambia en cada arranque
// (ej. Date.now()) hace que CUALQUIER restart normal del SW (idle timeout,
// reinicio del navegador/PC) sea tratado como import de script nuevo y
// Chrome lo rechaza (NetworkError), abortando todo el resto de este archivo
// —listeners, alarms, todo— hasta el próximo reinstall real. Para forzar
// que la extensión tome cambios en estos archivos durante desarrollo, usar
// el botón "Update"/reload de chrome://extensions (reinstala de verdad).
importScripts('background/yt-history.js');
importScripts('background/download-router.js');
importScripts('background/endpoint-registry.js');
importScripts('background/debug-capture.js');
importScripts('background/cdp-deliver.js');
importScripts('background/cloud-ask-supervisor.js');
importScripts('background/vigilia-cdp-guard.js');
importScripts('background/control-identities.js');
importScripts('background/control-missions.js');
importScripts('background/control-orchestrator.js');
importScripts('background/control-auto-cycle.js');
importScripts('background/relay-reinjector.js');
importScripts('background/session-memory.js');
importScripts('background/llm-workspace.js');
importScripts('background/page-agent.js');
importScripts('background/navigator.js');
// Vesper Desktop shares Aurora Hub's browser commands and Scratchpad.
importScripts('background/vesper-base.js');
importScripts('background/vesper-bridge.js');
importScripts('background/vesper-scratchpad-window.js');
importScripts('background/vesper-scratchpad-api.js');
// DEBUG TEMPORAL: cazando un robo de foco a nivel OS (Chrome pasa al frente
// sobre otra app, ej. VSCode) que ocurre "cuando Aurora entrega el resultado
// de una tool, hasta el send". chrome.windows.onFocusChanged es la única
// señal real de foco de SO disponible para una extensión; se correlaciona
// con __auroraDebugLog(...) llamado desde cdp-deliver.js en los puntos
// sospechosos (despertar, op text, op submit, attach fresco). Sacar todo
// esto (este bloque + las llamadas en cdp-deliver.js) una vez resuelto.
globalThis.__auroraFocusDebugLog = globalThis.__auroraFocusDebugLog || [];
globalThis.__auroraDebugLog = (event, detail) => {
  try {
    const buf = globalThis.__auroraFocusDebugLog;
    buf.push({ t: Date.now(), event, detail: detail || null });
    if (buf.length > 300) buf.shift();
  } catch (_) {}
};
chrome.windows.onFocusChanged.addListener(windowId => {
  globalThis.__auroraDebugLog('os_focus_changed', {
    windowId, none: windowId === chrome.windows.WINDOW_ID_NONE,
  });
});

const AURORA    = 'http://localhost:7779';
const AURORA_WS = 'ws://localhost:7779/ext/ws';
const WORKSPACE_SURFACE_SETTING = 'aurora_workspace_surface_v1';
const WORKSPACE_SURFACE_LOCAL = 'aurora_workspace_surface_local_v1';
const EXPLICIT_RELOAD_SETTING  = 'aurora_explicit_reload_v1';
const EXPLICIT_RELOAD_LOCAL = 'aurora_explicit_reload_local_v1';
const EXPLICIT_RELOAD_TTL_MS = 2 * 60 * 1000;
const WORKSPACE_WORKER_ID = crypto.randomUUID();
const UI_VIEW_SETTING = 'aurora_ui_views_v1';
const BROWSER_INSTANCE_LOCAL    = 'aurora:browser_instance_id_v1';
const THEME_TOKENS_LOCAL         = 'aurora:theme_tokens_v1';
let _browserInstancePromise = null;
let _auroraThemeTokens = Object.freeze({ accent: '', animated: false });

// Tabs del usuario autorizadas explícitamente por aurora.tabs.list para el
// mismo agente. Esto elimina la fricción de obligar a reabrir una pestaña en
// el workspace, sin convertir un tabId adivinado en permiso permanente.
const EXPLICIT_USER_TAB_GRANT_MS = 10 * 60 * 1000;
// Modo de acceso a las pestañas REALES del usuario: 'ask' (grant temporal vía
// tabs.list), 'workspace' (nunca toca tabs del usuario) o 'allow' (permanente).
// Se lee de ajustes/userTabAccess y se cachea; se refresca al vuelo por push.
const USER_TAB_ACCESS_SETTING = 'userTabAccess';
// Modo de atajos de teclado enviados por CDP: 'ask' (solo navegación),
// 'allow' (todo) o 'blocked' (nada). Se cachea y se refresca por push.
const BROWSER_KEYS_SETTING = 'browserKeysMode';
let _browserKeysMode = 'ask';
let _browserKeysReady = null;
function _ensureBrowserKeysMode() {
  if (_browserKeysReady) return _browserKeysReady;
  _browserKeysReady = (async () => {
    try {
      await _ensureToken();
      const r = await fetch(`${AURORA}/db/ajustes/${BROWSER_KEYS_SETTING}`, {
        headers: _hdrs(), cache: 'no-store', signal: AbortSignal.timeout(3000),
      });
      if (r.ok) {
        const data = await r.json();
        const modo = String(data?.valor || '').trim();
        if (['allow', 'ask', 'blocked'].includes(modo)) _browserKeysMode = modo;
      }
    } catch (_) {}
    return _browserKeysMode;
  })();
  return _browserKeysReady;
}
function _setBrowserKeysMode(modo) {
  const limpio = String(modo || '').trim();
  if (!['allow', 'ask', 'blocked'].includes(limpio)) return;
  _browserKeysMode = limpio;
  _browserKeysReady = Promise.resolve(limpio);
}
let _userTabAccessMode = 'ask';
let _userTabAccessReady = null;
function _ensureUserTabAccess() {
  if (_userTabAccessReady) return _userTabAccessReady;
  _userTabAccessReady = (async () => {
    try {
      await _ensureToken();
      const r = await fetch(`${AURORA}/db/ajustes/${USER_TAB_ACCESS_SETTING}`, {
        headers: _hdrs(), cache: 'no-store', signal: AbortSignal.timeout(3000),
      });
      if (r.ok) {
        const data = await r.json();
        const modo = String(data?.valor || '').trim();
        if (['allow', 'ask', 'workspace'].includes(modo)) _userTabAccessMode = modo;
      }
    } catch (_) {}
    return _userTabAccessMode;
  })();
  return _userTabAccessReady;
}
function _setUserTabAccessMode(modo) {
  const limpio = String(modo || '').trim();
  if (!['allow', 'ask', 'workspace'].includes(limpio)) return;
  _userTabAccessMode = limpio;
  _userTabAccessReady = Promise.resolve(limpio);
}
const _explicitUserTabGrants = new Map(); // owner -> Map<tabId, expiresAt>
function _tabGrantOwner(owner) {
  return String(owner || 'llm').trim().toLowerCase() || 'llm';
}
function _grantExplicitUserTabs(owner, tabs = []) {
  const key = _tabGrantOwner(owner);
  const now = Date.now();
  const grants = _explicitUserTabGrants.get(key) || new Map();
  for (const [tabId, expiresAt] of grants) {
    if (expiresAt <= now) grants.delete(tabId);
  }
  const expiresAt = now + EXPLICIT_USER_TAB_GRANT_MS;
  for (const tab of tabs) {
    const tabId = Number(tab?.id ?? tab?.tabId);
    if (Number.isInteger(tabId) && tabId >= 0) grants.set(tabId, expiresAt);
  }
  _explicitUserTabGrants.set(key, grants);
}
function _hasExplicitUserTabGrant(owner, tabId) {
  // (el modo de acceso se consulta en el dispatcher; esto sólo evalúa el grant)
  const grants = _explicitUserTabGrants.get(_tabGrantOwner(owner));
  if (!grants) return false;
  const id = Number(tabId);
  const expiresAt = Number(grants.get(id) || 0);
  if (!Number.isInteger(id) || expiresAt <= Date.now()) {
    grants.delete(id);
    return false;
  }
  return true;
}
chrome.tabs.onRemoved.addListener(tabId => {
  for (const grants of _explicitUserTabGrants.values()) grants.delete(Number(tabId));
});

function _normalizeAuroraThemeTokens(tokens = {}) {
  const accent = String(tokens?.accent || '').trim();
  return Object.freeze({
    // Settings is the authority. Invalid or missing values remain empty so
    // CDP indicators never invent a color of their own.
    accent: /^#[0-9a-f]{6}$/i.test(accent) ? accent : '',
    animated: tokens?.animated === true,
  });
}

async function _loadAuroraThemeTokens() {
  try {
    const stored = await chrome.storage.local.get([THEME_TOKENS_LOCAL]);
    _auroraThemeTokens = _normalizeAuroraThemeTokens(stored?.[THEME_TOKENS_LOCAL]);
  } catch (_) {
    _auroraThemeTokens = _normalizeAuroraThemeTokens();
  }
  return _auroraThemeTokens;
}

function _saveAuroraThemeTokens(tokens) {
  return chrome.storage.local.set({ [THEME_TOKENS_LOCAL]: tokens });
}

function _currentAuroraThemeTokens() {
  return { ..._auroraThemeTokens };
}

const _auroraThemeTokensReady = _loadAuroraThemeTokens();

// Retardo (ms) antes de entregar el resultado de una tool y antes de mandar el
// "continúa" del autocontinuar. La verdad vive en la DB de Aurora
// (ajustes/messageTiming); el SW la cachea para no pegarle a la DB en cada
// entrega. perTab lo indexa la misma key que el autocontinuar
// (_vigiliaAutoContinueKey); un campo null/ausente hereda del global.
const MESSAGE_TIMING_SETTING = 'messageTiming';
const _MSG_TIMING_MAX = 60_000;
let _messageTiming = { toolDelayMs: 0, autoContinueDelayMs: 0, perTab: {} };

function _clampDelay(value) {
  const n = Number(value);
  // -1 = modo manual (Aurora no procesa automáticamente, espera Reprocesar)
  if (n === -1) return -1;
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(_MSG_TIMING_MAX, Math.round(n));
}

function _normalizeMessageTiming(raw = {}) {
  const perTab = {};
  const rawPerTab = raw && typeof raw.perTab === 'object' && raw.perTab ? raw.perTab : {};
  for (const [key, ov] of Object.entries(rawPerTab)) {
    if (!ov || typeof ov !== 'object') continue;
    const entry = {};
    if (ov.toolDelayMs != null) entry.toolDelayMs = _clampDelay(ov.toolDelayMs);
    if (ov.autoContinueDelayMs != null) entry.autoContinueDelayMs = _clampDelay(ov.autoContinueDelayMs);
    if (Object.keys(entry).length) perTab[String(key)] = entry;
  }
  return {
    toolDelayMs: _clampDelay(raw?.toolDelayMs),
    autoContinueDelayMs: _clampDelay(raw?.autoContinueDelayMs),
    perTab,
  };
}

async function _loadMessageTiming() {
  try {
    await _ensureToken();
    const r = await fetch(`${AURORA}/db/ajustes/${MESSAGE_TIMING_SETTING}`, {
      headers: _hdrs(), cache: 'no-store', signal: AbortSignal.timeout(3000),
    });
    if (r.ok) {
      const data = await r.json();
      _messageTiming = _normalizeMessageTiming(data?.valor ? JSON.parse(data.valor) : {});
    }
  } catch (_) {}
  return _messageTiming;
}

async function _persistMessageTiming() {
  await _ensureToken();
  await fetch(`${AURORA}/db/ajustes/${MESSAGE_TIMING_SETTING}`, {
    method: 'PUT',
    headers: _hdrs(),
    body: JSON.stringify({ valor: JSON.stringify(_messageTiming) }),
  });
}

// kind: 'tool' | 'autoContinue'. owner: el owner de la sesión (para resolver la
// key por-tab). Devuelve el override de la tab si existe, si no el global.
function _resolveMessageDelay(kind, owner) {
  const field = kind === 'autoContinue' ? 'autoContinueDelayMs' : 'toolDelayMs';
  let tabValue;
  try {
    const key = _vigiliaAutoContinueKey(owner || {});
    const ov = _messageTiming.perTab?.[key];
    if (ov && ov[field] != null) tabValue = ov[field];
  } catch (_) {}
  return _clampDelay(tabValue != null ? tabValue : _messageTiming[field]);
}

const _messageTimingReady = _loadMessageTiming();

// Prompts de la columna de steering (herramientas de mensajes) = biblioteca de
// prompts de Aurora (/db/prompts) filtrada por subtipo='steering'. El content
// script corre en otro origen y no puede tocar la DB — el SW le hace de proxy.
// Los ~18 prompts base se siembran una sola vez (flag ajustes/steeringPromptsSeeded).
const STEERING_PROMPTS_SEED_FLAG = 'steeringPromptsSeeded';
let _steeringSeedPromise = null;

async function _steeringPromptsSeededFlag() {
  try {
    const r = await fetch(`${AURORA}/db/ajustes/${STEERING_PROMPTS_SEED_FLAG}`, {
      headers: _hdrs(), cache: 'no-store', signal: AbortSignal.timeout(3000),
    });
    const d = await r.json();
    return d?.valor === '1';
  } catch (_) { return false; }
}

async function _steeringSeedPrompts(prompts) {
  if (_steeringSeedPromise) return _steeringSeedPromise;
  _steeringSeedPromise = (async () => {
    await _ensureToken();
    if (await _steeringPromptsSeededFlag()) return { ok: true, skipped: true };
    const existing = await fetch(`${AURORA}/db/prompts?subtipo=steering&limit=1`, {
      headers: _hdrs(), cache: 'no-store',
    }).then(r => (r.ok ? r.json() : [])).catch(() => []);
    if (!existing.length) {
      for (const p of prompts) {
        const body = {
          nombre: String(p.label || p.id || '').slice(0, 200),
          contenido: String(p.prompt || '').slice(0, 12000),
          tipo: 'manual', subtipo: 'steering',
          categoria: p.tier === 'advanced' ? 'advanced' : 'simple',
        };
        const id = String(p.id || '').trim();
        if (id) body.id = id;
        await fetch(`${AURORA}/db/prompts`, {
          method: 'POST', headers: _hdrs(), body: JSON.stringify(body),
        }).catch(() => {});
      }
    }
    await fetch(`${AURORA}/db/ajustes/${STEERING_PROMPTS_SEED_FLAG}`, {
      method: 'PUT', headers: _hdrs(), body: JSON.stringify({ valor: '1' }),
    }).catch(() => {});
    const rows = await fetch(`${AURORA}/db/prompts?subtipo=steering&limit=200`, {
      headers: _hdrs(), cache: 'no-store',
    }).then(r => (r.ok ? r.json() : [])).catch(() => []);
    return { ok: true, prompts: rows };
  })().finally(() => { _steeringSeedPromise = null; });
  return _steeringSeedPromise;
}

async function _steeringPromptsAction(msg) {
  await _ensureToken();
  const action = String(msg.action || 'list');
  const H = _hdrs();
  if (action === 'list') {
    const [seeded, r] = await Promise.all([
      _steeringPromptsSeededFlag(),
      fetch(`${AURORA}/db/prompts?subtipo=steering&limit=200`, { headers: H, cache: 'no-store' }),
    ]);
    return { ok: true, seeded, prompts: r.ok ? await r.json() : [] };
  }
  if (action === 'seed') {
    return _steeringSeedPrompts(Array.isArray(msg.prompts) ? msg.prompts : []);
  }
  if (action === 'save') {
    const body = {
      nombre: String(msg.nombre || '').slice(0, 200),
      contenido: String(msg.contenido || '').slice(0, 12000),
      tipo: 'manual', subtipo: 'steering',
      categoria: msg.categoria === 'advanced' ? 'advanced' : 'simple',
    };
    if (msg.id) body.id = String(msg.id);
    if (!body.nombre || !body.contenido) return { ok: false, error: 'nombre y contenido requeridos' };
    const r = await fetch(`${AURORA}/db/prompts`, { method: 'POST', headers: H, body: JSON.stringify(body) });
    return r.ok ? { ok: true, ...(await r.json()) } : { ok: false, error: `save -> ${r.status}` };
  }
  if (action === 'delete') {
    const id = encodeURIComponent(String(msg.id || ''));
    if (!id) return { ok: false, error: 'id requerido' };
    const r = await fetch(`${AURORA}/db/prompts/${id}`, { method: 'DELETE', headers: H });
    return { ok: r.ok };
  }
  if (action === 'history_list') {
    const r = await fetch(`${AURORA}/db/prompts/historial?limit=8`, { headers: H, cache: 'no-store' });
    return { ok: r.ok, history: r.ok ? await r.json() : [] };
  }
  if (action === 'history_add') {
    const contenido = String(msg.contenido || '').slice(0, 12000);
    if (!contenido) return { ok: false, error: 'contenido requerido' };
    const r = await fetch(`${AURORA}/db/prompts/historial`, {
      method: 'POST', headers: H, body: JSON.stringify({ contenido }),
    });
    return { ok: r.ok };
  }
  return { ok: false, error: `acción desconocida: ${action}` };
}

// Add-ons de aihub (Ajustes → Add-ons). La verdad vive en la DB de Aurora
// (ajustes/centro_mando). El SW sólo cachea el objeto de flags en memoria para
// difundirlo rápido a las tabs de proveedores/YouTube; no usa chrome.storage.
let _addonStates = null;
let _addonStatesReady = null;
function _ensureAddonStates() {
  if (_addonStatesReady) return _addonStatesReady;
  _addonStatesReady = (async () => {
    try {
      await _ensureToken();
      const r = await fetch(`${AURORA}/db/ajustes/centro_mando`, {
        headers: _hdrs(), cache: 'no-store', signal: AbortSignal.timeout(3000),
      });
      if (r.ok) {
        const data = await r.json();
        _addonStates = data?.valor ? JSON.parse(data.valor) : {};
      }
    } catch (_) {}
    return _addonStates || {};
  })();
  return _addonStatesReady;
}
const _ADDON_TAB_URLS = [
  'https://chatgpt.com/*', 'https://chat.openai.com/*', 'https://gemini.google.com/*',
  'https://chat.deepseek.com/*', 'https://chat.qwen.ai/*',
  'https://kimi.moonshot.cn/*', 'https://kimi.com/*', 'https://www.kimi.com/*',
  'https://kimi.ai/*', 'https://www.kimi.ai/*', 'https://meta.ai/*', 'https://www.meta.ai/*',
  'https://claude.ai/*', 'https://grok.com/*', 'https://x.ai/*', 'https://x.com/i/grok*',
  'https://poe.com/*', 'https://perplexity.ai/*', 'https://www.perplexity.ai/*',
  'https://www.youtube.com/*', 'https://youtube.com/*', 'https://m.youtube.com/*',
  // Video Distiller local and future Vesper dev UI (only broadcast addon states).
  'http://127.0.0.1:8765/*', 'http://localhost:8765/*',
  'http://127.0.0.1:1420/*', 'http://localhost:1420/*',
];
// key de add-on -> cómo re-inyectar su content script para encenderlo en caliente.
const _ADDON_INJECT = Object.freeze({
  addonSteering: { world: 'ISOLATED', files: ['content-scripts/vigilia/puente/steering-isolated.js'] },
  addonProgreso: { world: 'ISOLATED', files: ['content-scripts/vigilia/puente/progreso-isolated.js'] },
  ramAligerador: { world: 'MAIN', files: ['content-scripts/vigilia/aligerador.js'] },
  boldGreen: { world: 'ISOLATED', files: ['content-scripts/bold-hud.js'] },
  addonYtCaptures: { world: 'ISOLATED', files: ['content-scripts/yt-captures.js'], yt: true },
  addonYtNoAmbient: { world: 'MAIN', files: ['content-scripts/yt-noambient.js'], yt: true },
});
const _ADDON_DEFAULT_ON = new Set([
  'boldGreen', 'addonSteering', 'addonProgreso', 'addonYtCaptures', 'addonYtNoAmbient',
]);
const _addonOn = (states, key) => (key in states ? states[key] === true : _ADDON_DEFAULT_ON.has(key));

async function _broadcastAddons(previous = {}) {
  const states = _addonStates || {};
  try {
    const tabs = await chrome.tabs.query({ url: _ADDON_TAB_URLS });
    // Push del dataset + broadcast (apagar es instantáneo: addons-isolated
    // desmonta el add-on en caliente).
    await Promise.all(tabs.map(async tab => {
      if (!tab?.id) return;
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true }, world: 'ISOLATED',
          func: st => {
            const map = {
              boldGreen: 'auroraBoldGreen', ramAligerador: 'auroraRamAligerador',
              addonSteering: 'auroraAddonSteering', addonProgreso: 'auroraAddonProgreso',
              addonYtCaptures: 'auroraAddonYtCaptures',
              addonYtNoAmbient: 'auroraAddonYtNoAmbient',
            };
            const on = new Set(['boldGreen', 'addonSteering', 'addonProgreso', 'addonYtCaptures', 'addonYtNoAmbient']);
            const r = document.documentElement;
            for (const [k, a] of Object.entries(map)) r.dataset[a] = ((k in st) ? st[k] === true : on.has(k)) ? '1' : '0';
          },
          args: [states],
        });
      } catch (_) {}
      chrome.tabs.sendMessage(tab.id, { type: 'AURORA_ADDONS', states }).catch(() => {});
    }));
    // Encender en caliente: re-inyectar el script de cada add-on que pasó a ON.
    // Bold Green may lose its style node after a service-worker restart or
    // an older add-on bridge disposing its script. Reinjecting is idempotent
    // (bold-hud.js calls reload() when already mounted), even if the flag
    // stayed enabled across both snapshots.
    const encendidos = Object.keys(_ADDON_INJECT).filter(k =>
      _addonOn(states, k) && (k === 'boldGreen' || !_addonOn(previous, k)));
    if (encendidos.length) {
      const ytTabs = tabs.filter(t => /(?:^|\.)youtube\.com$/.test(_hostOf(t.url)));
      const aiTabs = tabs.filter(t => !/(?:^|\.)youtube\.com$/.test(_hostOf(t.url)));
      for (const key of encendidos) {
        const spec = _ADDON_INJECT[key];
        for (const tab of (spec.yt ? ytTabs : aiTabs)) {
          if (!tab?.id) continue;
          chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true }, world: spec.world, files: spec.files,
          }).catch(() => {});
        }
      }
    }
    return tabs.length;
  } catch (_) { return 0; }
}
function _hostOf(url) { try { return new URL(url).hostname.toLowerCase(); } catch (_) { return ''; } }

let _offscreenClipboardQueue = Promise.resolve();
const _sessionMemory = AuroraSessionMemory.create({ storage: chrome.storage.session });

function getBrowserInstanceId() {
  if (_browserInstancePromise) return _browserInstancePromise;
  _browserInstancePromise = (async () => {
    const stored = await chrome.storage.local.get([BROWSER_INSTANCE_LOCAL]);
    let id = stored[BROWSER_INSTANCE_LOCAL];
    if (!id) {
      id = globalThis.crypto?.randomUUID?.() || `browser-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      await chrome.storage.local.set({ [BROWSER_INSTANCE_LOCAL]: id });
    }
    return String(id);
  })();
  return _browserInstancePromise;
}

// Corre `message` contra offscreen.html (lo crea si hace falta y lo cierra al
// terminar). Todo pasa por la misma cola: un solo documento offscreen a la vez.
function viaOffscreen(message, errorPorDefecto) {
  const task = async () => {
    const url = chrome.runtime.getURL('offscreen.html');
    const contexts = chrome.runtime.getContexts
      ? await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })
      : [];
    if (!contexts.length) {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html', reasons: ['CLIPBOARD'],
        justification: 'Leer o escribir el clipboard solicitado por una tool de Aurora sin depender del foco del sidepanel.',
      });
    }
    try {
      const response = await chrome.runtime.sendMessage(message);
      if (!response?.ok) throw new Error(response?.error || errorPorDefecto);
      return response;
    } finally {
      await chrome.offscreen.closeDocument().catch(() => {});
    }
  };
  const pending = _offscreenClipboardQueue.then(task, task);
  _offscreenClipboardQueue = pending.catch(() => {});
  return pending;
}

function clipboardViaOffscreen(action, text = '') {
  return viaOffscreen({ type: 'AURORA_OFFSCREEN_CLIPBOARD', action, text }, 'clipboard offscreen no disponible');
}

// Copia al clipboard el mismo prompt agéntico del botón {} del footer de Aurora.
async function copiarPromptAgentico() {
  await _ensureToken();
  return viaOffscreen(
    { type: 'AURORA_OFFSCREEN_PRIMER', base: AURORA, headers: _hdrs() },
    'no se pudo generar el prompt agéntico',
  );
}




self.__auroraRelayBgLog = self.__auroraRelayBgLog || [];
function _bgMark(phase, detail = '') {
  self.__auroraRelayBgLog.push({ t: Date.now(), phase, detail: String(detail || '').slice(0, 240) });
  if (self.__auroraRelayBgLog.length > 300) self.__auroraRelayBgLog.shift();
}

const _tabTurnPane = tabId => `tab:${Number(tabId)}`;









try {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true })
    ?.catch(e => console.warn('[BG] sidePanel:', e));
} catch (e) { console.warn('[BG] sidePanel no soportado en este navegador:', e); }

// Donde el side panel existe, openPanelOnActionClick:true intercepta el clic y
// este listener nunca corre. Sin la API, el ícono no hacía absolutamente nada:
// al menos que abra Aurora en pestaña (newtab.html ya es la UI completa).
if (!chrome.sidePanel) {
  chrome.action.onClicked.addListener(() => { _restoreNewtab().catch(() => {}); });
}

const CONTEXT_MENU_RELOAD_ID = 'aurora_reload';
const CONTEXT_MENU_OPEN_POPUP_ID = 'aurora_open_popup';
const CONTEXT_MENU_CAPTURE_PAGE_ID = 'aurora_capture_page_popup';
const CONTEXT_MENU_CAPTURE_YOUTUBE_ID = 'aurora_capture_youtube_popup';

async function openAuroraCaptureWindow(mode, tab) {
  const target = _isUserTab(tab) ? tab : await getActiveUserTab();
  const query = new URLSearchParams({ mode });
  if (target?.id != null) query.set('tabId', String(target.id));
  await chrome.windows.create({
    url: chrome.runtime.getURL('capture-popup.html?' + query.toString()),
    type: 'popup', width: 640, height: 745, focused: true,
  });
}

async function openAuroraPopupWindow(windowId) {
  // The real toolbar-anchored popup, not a standalone browser window.
  // Chrome 127+ / Helium exposes action.openPopup even with the side panel on.
  const options = Number.isInteger(windowId) ? { windowId } : {};
  return chrome.action.openPopup(options);
}
chrome.contextMenus.removeAll(() => {
  chrome.contextMenus.create({ id: CONTEXT_MENU_RELOAD_ID, title: '🔄 Recargar Aurora', contexts: ['action'] });
  chrome.contextMenus.create({ id: CONTEXT_MENU_OPEN_POPUP_ID, title: 'Abrir pop-up', contexts: ['action'] });
  chrome.contextMenus.create({ id: CONTEXT_MENU_CAPTURE_PAGE_ID, title: 'Capturar contenido de página…', contexts: ['action'] });
  chrome.contextMenus.create({ id: CONTEXT_MENU_CAPTURE_YOUTUBE_ID, title: 'Capturar YouTube…', contexts: ['action'] });
  auroraDownloadMenuInit();
});
function _reloadSurfaces(surfaces) {
  return ['newtab', 'sidepanel'].filter(surface => surfaces.includes(surface));
}

function _validReloadIntent(payload) {
  if (!Array.isArray(payload?.surfaces) || !Number.isSafeInteger(payload.ts)) return null;
  const age = Date.now() - payload.ts;
  if (age < 0 || age > EXPLICIT_RELOAD_TTL_MS) return null;
  return { surfaces: _reloadSurfaces(payload.surfaces), ts: payload.ts };
}

// Capture the open surfaces before reload dispatches pagehide. Local storage
// survives an extension reload, while storage.session is cleared by Chromium.
async function _armExplicitReload() {
  const snapshot = await _loadWorkspaceSurface();
  const surfaces = snapshot?.open ? (
    Array.isArray(snapshot.open_surfaces) && snapshot.open_surfaces.length
      ? snapshot.open_surfaces : [snapshot.preferred_surface || snapshot.last_surface]
  ) : [];
  const payload = { surfaces: _reloadSurfaces(surfaces), ts: Date.now(), worker: WORKSPACE_WORKER_ID };
  try {
    await chrome.storage.local.set({ [EXPLICIT_RELOAD_LOCAL]: payload });
    return payload;
  } catch (_) {}

  // A single writable source for each intent avoids replay from a second copy.
  await _ensureToken();
  const response = await fetch(`${AURORA}/db/ajustes/${EXPLICIT_RELOAD_SETTING}`, {
    method: 'PUT',
    headers: _hdrs(),
    body: JSON.stringify({ valor: JSON.stringify(payload) }),
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`explicit reload HTTP ${response.status}`);
  return payload;
}

async function _consumeExplicitReload() {
  let local;
  try {
    local = (await chrome.storage.local.get(EXPLICIT_RELOAD_LOCAL))?.[EXPLICIT_RELOAD_LOCAL];
  } catch (_) {}
  if (local !== undefined) {
    const payload = _validReloadIntent(local);
    // A boot callback that raced the reload button must leave the flag for
    // the next worker. Remove it before restoring to prevent replay.
    if (payload && local.worker === WORKSPACE_WORKER_ID) return null;
    try {
      await chrome.storage.local.remove(EXPLICIT_RELOAD_LOCAL);
    } catch (_) {
      return null;
    }
    return payload;
  }

  try {
    if (!await _ensureToken()) return null;
    const headers = _hdrs();
    const response = await fetch(`${AURORA}/db/ajustes/${EXPLICIT_RELOAD_SETTING}`, {
      headers, cache: 'no-store', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const raw = _parseWorkspaceSurface(data?.valor);
    if (!raw) return null;
    const payload = _validReloadIntent(raw);
    if (payload && raw.worker === WORKSPACE_WORKER_ID) return null;
    const removed = await fetch(`${AURORA}/db/ajustes/${EXPLICIT_RELOAD_SETTING}`, {
      method: 'DELETE', headers, signal: AbortSignal.timeout(3000),
    });
    if (removed.ok) return payload;
  } catch (_) {}
  return null;
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === CONTEXT_MENU_CAPTURE_PAGE_ID || info.menuItemId === CONTEXT_MENU_CAPTURE_YOUTUBE_ID) {
    openAuroraCaptureWindow(info.menuItemId === CONTEXT_MENU_CAPTURE_YOUTUBE_ID ? 'youtube' : 'page', tab)
      .catch(error => console.warn('[Aurora] capturador:', error));
    return;
  }
  if (info.menuItemId === CONTEXT_MENU_OPEN_POPUP_ID) {
    openAuroraPopupWindow(tab?.windowId).catch(error => console.warn('[Aurora] no se pudo abrir pop-up:', error));
    return;
  }
  if (info.menuItemId === CONTEXT_MENU_RELOAD_ID) {
    _armExplicitReload()
      .then(() => chrome.runtime.reload())
      .catch(error => console.warn('[BG] reload cancelado:', error?.message || String(error)));
  }
});

const EXT_WS_WATCHDOG_ALARM = 'aurora-ext-ws-watchdog-v1';
const EXT_WS_RESULT_OUTBOX = 'aurora:ext_result_outbox_v1';
const EXT_WS_KEEPALIVE_MS = 20000;
const EXT_WS_STALE_MS = 55000;
const EXT_WS_OUTBOX_LIMIT = 50;
let _extWs = null;
let _extWsRetry = null;
let _extWsGeneration = 0;
let _extWsAckGeneration = 0;
let _auroraServerRuntimeId = '';
let _extWsConnectPromise = null;
let _extWsRetryAttempt = 0;
let _extWsLastRxAt = 0;
let _extWsLastTxAt = 0;
let _extWsLastPongAt = 0;
let _extWsKeepaliveTimer = null;
let _extWsOutboxQueue = Promise.resolve();
let _auroraToken = null;
let _auroraUserId = null;

// El token del usuario vive en memoria del service worker; la UI lo entrega
// de nuevo mediante AURORA_SAVE_AUTH cuando monta (Aurora no usa
// chrome.storage como almacén de autenticación). Pero un reload de la
// extensión borra esta memoria ANTES de que la UI llegue a re-entregarlo, y
// si nadie tiene el panel/popup abierto en ese momento, el fondo se queda
// sin token indefinidamente. Si no hay token todavía, se lo pedimos
// directamente a /db/usuarios/activo -- el mismo endpoint público que ya usa
// el login -- en vez de depender de que alguien abra la UI primero.
let _auroraTokenFetchPromise = null;
async function _fetchToken() {
  if (_auroraToken) return _auroraToken;
  if (_auroraTokenFetchPromise) return _auroraTokenFetchPromise;
  _auroraTokenFetchPromise = (async () => {
    try {
      const response = await fetch(`${AURORA}/db/usuarios/activo`, {
        cache: 'no-store', signal: AbortSignal.timeout(3000),
      });
      if (response.ok) {
        const data = await response.json();
        if (data?.ok && data.token) {
          _auroraToken = data.token;
          _auroraUserId = data.usuario_id ?? null;
        }
      }
    } catch (_) {}
    return _auroraToken;
  })();
  try { return await _auroraTokenFetchPromise; }
  finally { _auroraTokenFetchPromise = null; }
}

async function _ensureToken() {
  return _fetchToken();
}

function _hdrs() {
  const h = { 'Content-Type': 'application/json' };
  if (_auroraToken) h.Authorization = 'Bearer ' + _auroraToken;
  return h;
}


let _workspaceSurfaceCache = null;
let _workspaceSurfaceQueue = Promise.resolve();

function _parseWorkspaceSurface(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

async function _loadWorkspaceSurface(forceRemote = false) {
  if (_workspaceSurfaceCache && !forceRemote) return _workspaceSurfaceCache;

  let local = null;
  try {
    const stored = await chrome.storage.local.get(WORKSPACE_SURFACE_LOCAL);
    local = _parseWorkspaceSurface(stored?.[WORKSPACE_SURFACE_LOCAL]);
    if (local && !forceRemote) return (_workspaceSurfaceCache = local);
  } catch (_) {}

  let remote = null;
  try {
    await _ensureToken();
    const response = await fetch(`${AURORA}/db/ajustes/${WORKSPACE_SURFACE_SETTING}`, {
      headers: _hdrs(),
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) {
      const data = await response.json();
      remote = _parseWorkspaceSurface(data.valor);
    }
  } catch (_) {}

  if (remote && (!local || Number(remote.updated_at || 0) > Number(local.updated_at || 0))) {
    try {
      await chrome.storage.local.set({ [WORKSPACE_SURFACE_LOCAL]: remote });
    } catch (_) {}
    local = remote;
  }

  _workspaceSurfaceCache = local;
  return _workspaceSurfaceCache;
}

async function _saveWorkspaceSurface(snapshot) {
  _workspaceSurfaceCache = snapshot;

  try {
    await chrome.storage.local.set({ [WORKSPACE_SURFACE_LOCAL]: snapshot });
  } catch (_) {}

  try {
    await _ensureToken();
    const response = await fetch(`${AURORA}/db/ajustes/${WORKSPACE_SURFACE_SETTING}`, {
      method: 'PUT',
      headers: _hdrs(),
      body: JSON.stringify({ valor: JSON.stringify(snapshot) }),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error(`workspace HTTP ${response.status}`);
  } catch (error) {
    console.warn('[BG] workspace surface DB:', error?.message || String(error));
  }
}

let _uiViewsCache = null;
let _uiViewsQueue = Promise.resolve();

async function _loadUiViews(forceRemote = false) {
  if (_uiViewsCache && !forceRemote) return _uiViewsCache;
  try {
    await _ensureToken();
    const response = await fetch(`${AURORA}/db/ajustes/${UI_VIEW_SETTING}`, {
      headers: _hdrs(),
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) {
      const data = await response.json();
      const parsed = data.valor ? JSON.parse(data.valor) : null;
      _uiViewsCache = parsed && typeof parsed === 'object' ? parsed : {};
    } else {
      _uiViewsCache = _uiViewsCache || {};
    }
  } catch (_) {
    _uiViewsCache = _uiViewsCache || {};
  }
  return _uiViewsCache;
}

async function _saveUiViews(views) {
  _uiViewsCache = views;
  const task = async () => {
    try {
      await _ensureToken();
      const response = await fetch(`${AURORA}/db/ajustes/${UI_VIEW_SETTING}`, {
        method: 'PUT',
        headers: _hdrs(),
        body: JSON.stringify({ valor: JSON.stringify(views) }),
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new Error(`ui view HTTP ${response.status}`);
    } catch (error) {
      console.warn('[BG] ui view DB:', error?.message || String(error));
    }
  };
  _uiViewsQueue = _uiViewsQueue.catch(() => {}).then(task);
  await _uiViewsQueue;
}

async function _getUiView(context) {
  const key = AuroraSessionMemory.viewKey(context);
  if (!key) return { key: null, tab: null };
  const views = await _loadUiViews();
  return { key, tab: views[key]?.tab || null };
}

async function _setUiView(context, tab) {
  const key = AuroraSessionMemory.viewKey(context);
  const value = String(tab || '');
  if (!key) throw new Error('Falta identidad de superficie para guardar la vista');
  if (!/^[a-z0-9_-]{1,64}$/i.test(value)) throw new Error('Vista de Aurora inválida');
  const views = { ...(await _loadUiViews()) };
  views[key] = { tab: value, updatedAt: Date.now() };
  await _saveUiViews(views);
  return { key, tab: value };
}

function _recordWorkspaceSurface(msg) {
  const task = async () => {
    const previous = (await _loadWorkspaceSurface()) || {};
    const now = Number(msg.ts || Date.now());
    const surface = msg.surface === 'sidepanel' ? 'sidepanel' : 'newtab';
    const instanceId = String(msg.instanceId || `${surface}-unknown`);
    const instances = { ...(previous.instances || {}) };

    const cutoff = now - 10 * 60 * 1000;
    for (const [id, state] of Object.entries(instances)) {
      if (Number(state?.seen_at || 0) < cutoff) delete instances[id];
    }

    const priorInstance = instances[instanceId] || {};
    instances[instanceId] = {
      surface,
      windowId: Number.isInteger(msg.windowId) ? msg.windowId : (priorInstance.windowId ?? null),
      browserInstanceId: msg.browserInstanceId || priorInstance.browserInstanceId || await getBrowserInstanceId(),
      visible: !!msg.visible,
      focused: !!msg.focused,
      phase: String(msg.phase || 'state'),
      seen_at: now,
    };

    const isActive = !!msg.focused || (
      !!msg.visible && ['init', 'focus', 'visibility'].includes(String(msg.phase || ''))
    );

    const FRESCURA_MS = 5 * 60 * 1000;
    const abiertaPorSurface = tipo => Object.values(instances).some(inst =>
      inst.surface === tipo && inst.phase !== 'pagehide' && (now - Number(inst.seen_at || 0)) < FRESCURA_MS);
    const open_surfaces = ['newtab', 'sidepanel'].filter(abiertaPorSurface);
    const open = open_surfaces.length > 0;

    const snapshot = {
      version: 2,
      open,
      open_surfaces,
      preferred_surface: isActive ? surface : (previous.preferred_surface || surface),
      last_surface: isActive ? surface : (previous.last_surface || surface),
      last_instance_id: isActive ? instanceId : (previous.last_instance_id || instanceId),
      last_active_at: isActive ? now : Number(previous.last_active_at || now),
      instances,
      updated_at: now,
    };

    await _saveWorkspaceSurface(snapshot);
    return snapshot;
  };

  _workspaceSurfaceQueue = _workspaceSurfaceQueue.then(task, task);
  return _workspaceSurfaceQueue;
}

async function _abrirSidePanelForzado(windowId) {
  const helperTab = await chrome.tabs.create({
    windowId, url: chrome.runtime.getURL('newtab.html') + '?aurora_helper=1', active: false,
  });
  const target = { tabId: helperTab.id };
  try {
    await new Promise(resolve => {
      const onUpdated = (tabId, info) => {
        if (tabId !== helperTab.id || info.status !== 'complete') return;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      };
      chrome.tabs.onUpdated.addListener(onUpdated);
      setTimeout(resolve, 3000);
    });
    await chrome.debugger.attach(target, '1.3');
    await chrome.debugger.sendCommand(target, 'Runtime.enable');
    await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
      expression: `
        (() => {
          const b = document.createElement('button');
          b.id = '__aurora_forced_sidepanel_open';
          b.style.cssText = 'position:fixed;top:0;left:0;width:8px;height:8px;opacity:0;';
          b.onclick = () => {
            chrome.sidePanel.setOptions({ path: 'sidepanel.html', enabled: true })
              .then(() => chrome.sidePanel.open({ windowId: ${windowId} }));
          };
          document.body.appendChild(b);
        })()
      `,
    });
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', clickCount: 1 });
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', clickCount: 1 });
    await new Promise(resolve => setTimeout(resolve, 600));
    return true;
  } finally {
    try { await chrome.debugger.detach(target); } catch (_) {}
    try { await chrome.tabs.remove(helperTab.id); } catch (_) {}
  }
}

async function _restoreSidepanel(reason) {
  if (!chrome.sidePanel) return { surface: 'sidepanel', forced: false, unsupported: true };
  await chrome.sidePanel.setOptions({ path: 'sidepanel.html', enabled: true });
  // _abrirSidePanelForzado dispara chrome.sidePanel.open(), que trae la
  // ventana entera de Chrome al frente (robo de foco a nivel pantalla, no
  // sólo de pestaña). Igual que _restoreNewtab/HOME_FOCUS_TAB: sólo un
  // pedido explícito del usuario puede justificar eso — en triggers
  // automáticos (reload de extensión, arranque) sólo se deja preparado.
  if (reason === 'explicit_request') {
    try {
      const win = await chrome.windows.getLastFocused({ populate: false });
      if (await _abrirSidePanelForzado(win.id)) return { surface: 'sidepanel', forced: true };
    } catch (error) {
      console.warn('[BG] open sidepanel forzado falló, queda preparado nomás:', error?.message || String(error));
    }
  }
  return { surface: 'sidepanel', prepared: true };
}

async function _restoreNewtab(activar = true) {
  const url = chrome.runtime.getURL('newtab.html');
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find(tab => tab.url === url || tab.pendingUrl === url);
  if (!existing) {
    const created = await chrome.tabs.create({ url, active: activar });
    return { surface: 'newtab', tabId: created.id };
  }
  if (activar) await chrome.tabs.update(existing.id, { active: true });
  return { surface: 'newtab', tabId: existing.id, reused: true };
}

// browser_startup/extension_installed/worker_boot son disparadores
// automáticos (arranque del navegador, reload de la extensión) — no un click
// del usuario. Robarle el foco de la ventana en ese momento interrumpe lo que
// esté haciendo. Sólo explicit_request (el usuario pidió reabrir Aurora) y el
// click directo en el ícono de la extensión deben activar la pestaña.
async function restoreWorkspaceSurface(reason = 'startup', forceSurfaces = null) {
  const activar = reason === 'explicit_request';
  // forceSurfaces: los botones "Recargar Aurora" capturan qué superficies
  // están abiertas ANTES de chrome.runtime.reload() -- ese reload dispara el
  // pagehide del sidepanel, que si no dejaría el snapshot en open:false y el
  // restore no reabriría nada. Con la lista capturada restauramos sin
  // depender de un snapshot que la propia recarga acaba de ensuciar.
  let surfaces = Array.isArray(forceSurfaces) ? forceSurfaces : null;
  if (!surfaces) {
    const snapshot = await _loadWorkspaceSurface(true);
    if (snapshot?.open === false) return { ok: true, restored: false, reason: 'was_closed' };
    surfaces = snapshot?.open_surfaces?.length
      ? snapshot.open_surfaces
      : [snapshot?.preferred_surface || snapshot?.last_surface].filter(Boolean);
  }
  if (!surfaces.length) return { ok: true, restored: false, reason: 'no_snapshot' };

  const resultados = [];
  for (const surface of surfaces) {
    resultados.push(surface === 'sidepanel' ? await _restoreSidepanel(reason) : await _restoreNewtab(activar));
  }
  return { ok: true, restored: true, surfaces: resultados };
}

let _workspaceStartupRestore;
function _restoreWorkspaceOnBoot(reason) {
  // Startup, installation and the boot timer can all run in one worker.
  // Share the claim and restore so a single flag cannot spawn two surfaces.
  return _workspaceStartupRestore ??= _consumeExplicitReload().then(flag => (
    flag ? restoreWorkspaceSurface('explicit_request', flag.surfaces) : restoreWorkspaceSurface(reason)
  ));
}

function _clearExtWsKeepalive() {
  if (_extWsKeepaliveTimer) clearInterval(_extWsKeepaliveTimer);
  _extWsKeepaliveTimer = null;
}

function _wsCurrent(ws, generation) {
  return _extWs === ws && _extWsGeneration === generation;
}

function _auroraRuntimeHealthy() {
  if (!_extWs || _extWs.readyState !== WebSocket.OPEN) return false;
  if (_extWsAckGeneration !== _extWsGeneration) return false;
  // No considerar Aurora lista hasta rehidratar epochs/stops del supervisor.
  // Evita que un heartbeat o Ask reviva una sesión detenida durante el pequeño
  // intervalo entre EXT_ACK y chrome.storage.session.get().
  if (!_auroraSupervisorStateLoaded) return false;
  const lastHealthy = Math.max(_extWsLastPongAt, _extWsLastRxAt);
  return Boolean(lastHealthy && Date.now() - lastHealthy < EXT_WS_STALE_MS);
}

function _wsSend(payload) {
  if (!_extWs || _extWs.readyState !== WebSocket.OPEN) return false;
  try {
    _extWs.send(JSON.stringify(payload));
    _extWsLastTxAt = Date.now();
    return true;
  } catch (_) { return false; }
}

function _scheduleExtWsReconnect(reason = 'retry') {
  if (_extWsRetry) clearTimeout(_extWsRetry);
  const attempt = _extWsRetryAttempt++;
  const base = Math.min(30000, 1000 * (2 ** Math.min(attempt, 5)));
  const delay = base + Math.floor(Math.random() * Math.max(250, base * 0.2));
  console.log(`[BG] ext/ws reconnect ${reason} in ${delay}ms`);
  _extWsRetry = setTimeout(() => {
    _extWsRetry = null;
    connectExtWs({ force: true, reason }).catch(() => {});
  }, delay);
}

function _queueExtWsOutbox(task) {
  _extWsOutboxQueue = _extWsOutboxQueue.then(task, task);
  return _extWsOutboxQueue;
}

async function _enqueueExtResult(message) {
  return _queueExtWsOutbox(async () => {
    const stored = await chrome.storage.local.get([EXT_WS_RESULT_OUTBOX]);
    const items = Array.isArray(stored[EXT_WS_RESULT_OUTBOX]) ? stored[EXT_WS_RESULT_OUTBOX] : [];
    const next = items.filter(item => item?.id !== message.id);
    next.push({ ...message, queuedAt: Date.now() });
    await chrome.storage.local.set({ [EXT_WS_RESULT_OUTBOX]: next.slice(-EXT_WS_OUTBOX_LIMIT) });
  });
}

async function _ackExtResult(id) {
  if (!id) return;
  return _queueExtWsOutbox(async () => {
    const stored = await chrome.storage.local.get([EXT_WS_RESULT_OUTBOX]);
    const items = Array.isArray(stored[EXT_WS_RESULT_OUTBOX]) ? stored[EXT_WS_RESULT_OUTBOX] : [];
    const next = items.filter(item => item?.id !== id);
    if (next.length !== items.length) {
      await chrome.storage.local.set({ [EXT_WS_RESULT_OUTBOX]: next });
    }
  });
}

async function _flushExtResultOutbox() {
  const stored = await chrome.storage.local.get([EXT_WS_RESULT_OUTBOX]);
  const items = Array.isArray(stored[EXT_WS_RESULT_OUTBOX]) ? stored[EXT_WS_RESULT_OUTBOX] : [];
  for (const item of items) {
    if (!_wsSend({
      id: item.id, type: 'EXT_RESULT', ok: !!item.ok,
      data: item.data ?? null, error: item.error ?? null,
    })) break;
  }
}

function _startExtWsKeepalive(ws, generation) {
  _clearExtWsKeepalive();
  _extWsKeepaliveTimer = setInterval(() => {
    if (!_wsCurrent(ws, generation) || ws.readyState !== WebSocket.OPEN) return;
    const lastHealthy = Math.max(_extWsLastPongAt, _extWsLastRxAt);
    if (lastHealthy && Date.now() - lastHealthy > EXT_WS_STALE_MS) {
      console.warn('[BG] ext/ws stale; forcing reconnect');
      try { ws.close(4000, 'stale'); } catch (_) {}
      return;
    }
    _wsSend({ type: 'EXT_PING', ts: Date.now(), generation });
  }, EXT_WS_KEEPALIVE_MS);
}

async function pairedWithVesper() {
  const storage = await chrome.storage.local.get(VESPER_SESSION_STORAGE_KEY);
  return Boolean(storage[VESPER_SESSION_STORAGE_KEY]);
}

function stopLegacyExtWs() {
  clearTimeout(_extWsRetry);
  _extWsRetry = null;
  _clearExtWsKeepalive();
  const socket = _extWs;
  _extWs = null;
  _extWsAckGeneration = 0;
  if (socket && socket.readyState <= WebSocket.OPEN) socket.close(1000, 'Paired with Vesper');
}

async function connectExtWs({ force = false, reason = 'connect' } = {}) {
  if (await pairedWithVesper()) return;
  const healthy = _extWs?.readyState === WebSocket.OPEN
    && Date.now() - Math.max(_extWsLastPongAt, _extWsLastRxAt) < EXT_WS_STALE_MS;
  if (!force && healthy) return;
  if (!force && _extWs?.readyState === WebSocket.CONNECTING) return;
  if (_extWsConnectPromise) return _extWsConnectPromise;

  _extWsConnectPromise = (async () => {
    if (_extWs && _extWs.readyState <= WebSocket.OPEN) {
      try { _extWs.close(4001, reason); } catch (_) {}
    }
    _clearExtWsKeepalive();
    if (!_auroraToken) _auroraToken = await _fetchToken();
    if (await pairedWithVesper()) return;
    const generation = ++_extWsGeneration;
    _extWsAckGeneration = 0;
    let ws;
    try {
      ws = new WebSocket(AURORA_WS + '?token=' + encodeURIComponent(_auroraToken || ''));
    } catch (error) {
      console.warn('[BG] ext/ws create error', error);
      _scheduleExtWsReconnect('create_error');
      return;
    }
    _extWs = ws;
    _extWsLastRxAt = Date.now();
    ws.onopen = async () => {
      if (!_wsCurrent(ws, generation)) return;
      _extWsRetryAttempt = 0;
      _extWsLastRxAt = Date.now();
      _extWsLastPongAt = Date.now();
      if (_extWsRetry) { clearTimeout(_extWsRetry); _extWsRetry = null; }
      const browserInstanceId = await getBrowserInstanceId();
      if (!_wsCurrent(ws, generation)) return;
      _wsSend({ type: 'EXT_HELLO', extensionId: chrome.runtime.id,
        browserInstanceId, extensions: ['aihub'], token: _auroraToken, generation });
      _startExtWsKeepalive(ws, generation);
      _flushExtResultOutbox().catch(error => {
        console.warn('[BG] ext/ws outbox:', error?.message || String(error));
      });
      notifyTabChange(null);
    };
    ws.onmessage = event => {
      if (!_wsCurrent(ws, generation)) return;
      _extWsLastRxAt = Date.now();
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.type === 'EXT_PONG') { _extWsLastPongAt = Date.now(); return; }
      if (msg.type === 'EXT_RESULT_ACK') {
        _ackExtResult(msg.id).catch(() => {});
        return;
      }
      if (msg.type === 'EXT_ACK') {
        _extWsLastPongAt = Date.now();
        _extWsAckGeneration = generation;
        _auroraServerRuntimeId = String(msg.serverRuntimeId || '');
        if (msg.token) {
          _auroraToken = msg.token;
          _auroraUserId = msg.usuario_id ?? null;
          chrome.runtime.sendMessage({ type: 'AURORA_TOKEN_UPDATE', token: _auroraToken,
            usuario_id: _auroraUserId, serverUrl: msg.serverUrl }).catch(() => {});
        }
        // EXT_ACK only confirms the backend connection. Endpoint identity is
        // registered by page lifecycle events; reconnecting the websocket must not
        // wake every provider tab or rewrite the registry while Aurora is idle.
        void _auroraRecoverPersistentSupervision('ext_ack').catch(error => {
          _bgMark('vigilia_cdp_recovery_error', error?.message || String(error));
        });
        return;
      }
      if (msg.type === 'EXT_CMD') {
        handleServerCmd(msg).catch(error => sendExtResult(msg.id, false, null, error?.message || String(error)));
      }
    };
    ws.onclose = () => {
      if (!_wsCurrent(ws, generation)) return;
      _clearExtWsKeepalive();
      _extWsAckGeneration = 0;
      _extWs = null;
      // El websocket del backend y la vigilancia CDP tienen ciclos de vida
      // distintos. Uvicorn --reload corta ext/ws cada vez que una tool edita
      // algo dentro de src/: abortar aquí el watcher soltaba el debugger en
      // mitad de deliverFeedback y podía perder un resultado ya ejecutado.
      // Sólo una cancelación explícita (Detener turno), el cierre de la tab o
      // un detach solicitado por el usuario deben destruir la vigilancia.
      _bgMark('aurora_server_offline_watchers_preserved', {
        watchers: _vigiliaCdpWatchers.size,
        executions: _vigiliaExecutions.size,
      });
      _scheduleExtWsReconnect('closed');
    };
    ws.onerror = () => {
      if (_wsCurrent(ws, generation)) try { ws.close(4002, 'socket_error'); } catch (_) {}
    };
  })().finally(() => { _extWsConnectPromise = null; });
  return _extWsConnectPromise;
}

async function sendExtResult(id, ok, data, error) {
  const message = { id, type: 'EXT_RESULT', ok: !!ok, data: data ?? null, error: error ?? null };
  try {
    await _enqueueExtResult(message);
    if (_extWs?.readyState === WebSocket.OPEN) await _flushExtResultOutbox();
    else connectExtWs({ reason: 'result_pending' }).catch(() => {});
  } catch (queueError) {
    console.warn('[BG] EXT_RESULT outbox:', queueError?.message || String(queueError));
  }
}

async function inspectYouTubeTranscript(tabId) {
  const execution = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: () => {
      const videoId = new URLSearchParams(location.search).get('v') || '';
      const player = document.querySelector('#movie_player');
      let response = null;
      try { response = player?.getPlayerResponse?.() || null; } catch (_) {}
      const responseVideoId = response?.videoDetails?.videoId || '';
      const tracks = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
      return {
        ready: !!response && !!videoId && responseVideoId === videoId,
        videoId,
        responseVideoId,
        transcriptAvailable: tracks.length > 0,
        trackCount: tracks.length,
      };
    },
  });
  return execution[0]?.result || { ready: false, transcriptAvailable: null, trackCount: 0 };
}

async function capturePageContextForTab(tab, allowFreshAmazonTab = true) {
  const amazonUrl = /^https:\/\/(?:www\.)?amazon\.[a-z.]+\/(?:dp|gp\/product)\/[A-Z0-9]{10}(?:[/?#]|$)/i.test(tab.url || '');
      const execution = chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          // Capture the actual visible document, not hidden dialogs (Amazon
          // keeps many role=dialog flyouts mounted with display:none).
          const LIMIT = 50000;
          const SKIP = new Set(['SCRIPT','STYLE','NOSCRIPT','TEMPLATE','SVG',
            'NAV','HEADER','FOOTER','ASIDE','BUTTON','INPUT','TEXTAREA',
            'SELECT','OPTION','IFRAME']);
          const BLOCK = new Set(['ARTICLE','SECTION','P','DIV','LI','H1','H2',
            'H3','H4','H5','H6','PRE','BLOCKQUOTE','TR','TD','TH','LABEL','BR']);
          const visible = node => {
            if (!node || node.hidden || node.inert || node.isContentEditable
                || node.getAttribute?.('aria-hidden') === 'true') return false;
            const css = getComputedStyle(node);
            return css.display !== 'none' && css.visibility !== 'hidden'
              && Number(css.opacity) >= 0.05
              && (!node.getClientRects || node.getClientRects().length > 0);
          };
          const extract = root => {
            const lines = [];
            const walk = node => {
              if (!node) return;
              if (node.nodeType === 3) {
                const value = String(node.nodeValue || '').replace(/\s+/g, ' ');
                if (value.trim()) lines.push(value);
                return;
              }
              if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
              const tag = String(node.tagName || '').toUpperCase();
              if (node.nodeType === 1 && (SKIP.has(tag) || !visible(node))) return;
              if (tag === 'IMG') {
                const alt = String(node.getAttribute?.('alt') || '').trim();
                if (alt) lines.push(' [imagen: ' + alt.slice(0, 140) + '] ');
                return;
              }
              if (tag === 'TR' && node.querySelectorAll) {
                const cells = [...node.querySelectorAll(':scope > th, :scope > td')]
                  .filter(visible)
                  .map(cell => String(cell.innerText || cell.textContent || '').replace(/\s+/g, ' ').trim())
                  .filter(Boolean);
                if (cells.length > 1) {
                  lines.push('\n' + cells.join(': ') + '\n');
                  return;
                }
              }
              if (BLOCK.has(tag)) lines.push('\n');
              for (const child of node.childNodes || []) walk(child);
              if (node.shadowRoot) walk(node.shadowRoot);
              if (BLOCK.has(tag)) lines.push('\n');
            };
            walk(root);
            return lines.join('').split(/\n+/)
              .map(line => line.replace(/[ \t]+/g, ' ').trim())
              .filter((line, index, all) => line && line !== all[index - 1])
              .join('\n');
          };
          const isAmazonProduct = /(^|\.)amazon\.[a-z.]+$/i.test(location.hostname)
            && !!document.querySelector('#productTitle, #dp-container');
          let texto = '';
          if (isAmazonProduct) {
            // Prefer product fields over the entire page: the buy box and
            // account / delivery modules can contain private user information.
            const parts = [];
            const used = new Set();
            const add = (label, selector) => {
              const node = document.querySelector(selector);
              if (!node || used.has(node) || !visible(node)) return;
              const value = extract(node).trim();
              if (!value) return;
              used.add(node);
              parts.push(label + '\n' + value);
            };
            add('Producto', '#productTitle, #title');
            add('Marca', '#bylineInfo');
            add('Precio mostrado', '#corePriceDisplay_desktop_feature_div .a-price .a-offscreen, #corePrice_feature_div .a-price .a-offscreen, #priceblock_ourprice, #priceblock_dealprice');
            add('Valoración', '#acrPopover');
            add('Características principales', '#feature-bullets');
            add('Características adicionales', '#productFactsDesktopExpanderContent, #productFactsDesktopExpander');
            add('Características generales', '#productOverview_feature_div');
            add('Variación seleccionada', '#variation_color_name, #variation_size_name, #variation_style_name');
            add('Descripción', '#productDescription');
            add('Contenido del fabricante', '#aplus_feature_div, #aplus');
            add('Especificaciones técnicas', '#productDetails_feature_div, #prodDetails');
            // Amazon keeps technical attribute tables mounted but collapsed.
            // Read only product specification rows, never hidden account flyouts.
            const specLines = [];
            const seenSpecs = new Set();
            const specRows = document.querySelectorAll(
              '#productDetails_feature_div table tr, #prodDetails table tr, ' +
              '#detailBullets_feature_div table tr, #technicalSpecifications_feature_div table tr, ' +
              '#productSpecifications_feature_div table tr'
            );
            for (const row of specRows) {
              const fields = [...row.querySelectorAll(':scope > th, :scope > td')]
                .map(cell => String(cell.textContent || '').replace(/\s+/g, ' ').trim())
                .filter(Boolean);
              if (fields.length < 2) continue;
              const line = fields[0] + ': ' + fields.slice(1).join(' | ');
              if (!seenSpecs.has(line)) {
                specLines.push(line);
                seenSpecs.add(line);
              }
              if (specLines.length >= 120) break;
            }
            if (specLines.length) parts.push('Ficha técnica detallada\n' + specLines.join('\n'));
            add('Detalles adicionales', '#detailBullets_feature_div');
            add('Especificaciones complementarias', '#technicalSpecifications_feature_div, #productSpecifications_feature_div');
            add('Información importante', '#importantInformation_feature_div');
            const asin = document.querySelector('#ASIN')?.value
              || location.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i)?.[1];
            if (asin) parts.push('ASIN: ' + String(asin).slice(0, 20));
            texto = parts.join('\n\n');
          }
          if (!texto) {
            const dialogs = [...(document.querySelectorAll?.('dialog[open], [role="dialog"]:not([aria-hidden="true"])') || [])];
            const dialog = dialogs.find(visible);
            const root = dialog || document.querySelector('article, main, [role="main"]') || document.body;
            texto = extract(root);
          }
          return {
            titulo: document.title, url: location.href,
            contenido: texto.slice(0, LIMIT),
            contenido_truncado: texto.length > LIMIT,
            seleccion: String(getSelection?.()?.toString?.() || '').trim().slice(0, 10000),
            metadata: { lang: document.documentElement.lang || '',
              description: document.querySelector('meta[name="description"]')?.content || '' },
          };
        },
      });
  let deadline;
  try {
    const res = await Promise.race([
      execution,
      new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error(
          'Chrome no pudo leer esta pestaña. Recarga la página después de actualizar Aurora e inténtalo otra vez.'
        )), amazonUrl && allowFreshAmazonTab ? 3500 : 8000);
      }),
    ]);
    return { ...(res[0]?.result || {}), tabId: tab.id, windowId: tab.windowId };
  } catch (error) {
    // Older Amazon renderer contexts sometimes stop accepting executeScript
    // after an extension update. A fresh background product tab is reliable.
    if (!amazonUrl || !allowFreshAmazonTab
        || !String(error?.message || '').startsWith('Chrome no pudo leer esta pestaña')) throw error;
    const current = await chrome.tabs.get(tab.id).catch(() => null);
    if (!current || current.url !== tab.url) throw error;
    const fresh = await chrome.tabs.create({ url: tab.url, windowId: tab.windowId, active: false });
    try {
      for (let i = 0; i < 30; i++) {
        const state = await chrome.tabs.get(fresh.id);
        if (state.status === 'complete') break;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      const data = await capturePageContextForTab(fresh, false);
      return { ...data, url: tab.url, tabId: tab.id, windowId: tab.windowId };
    } finally {
      await chrome.tabs.remove(fresh.id).catch(() => {});
    }
  } finally {
    clearTimeout(deadline);
  }
}

async function handleServerCmd(msg, reply = sendExtResult) {
  const { id, cmd, params = {} } = msg;
  switch (cmd) {
    case 'capture_active_tab': {
      const tab = await getActiveUserTab(params);
      if (!tab) { reply(id, false, null, 'no tab'); return; }
      const res = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => document.body?.innerText?.trim().slice(0, 50000) || '',
      });
      reply(id, true, { text: res[0]?.result || '', tab: { id: tab.id, windowId: tab.windowId, title: tab.title, url: tab.url } });
      return;
    }
    case 'capture_page_context': {
      const tab = await getActiveUserTab(params);
      if (!tab) { reply(id, false, null, 'no tab'); return; }
      reply(id, true, await capturePageContextForTab(tab));
      return;
    }
    case 'screenshot': {
      const tab = await getActiveUserTab(params);
      if (!tab) { reply(id, false, null, 'no tab'); return; }
      const dataUrl = await captureVisibleUserTab(tab, { format: 'png' });
      reply(id, true, { dataUrl, tab: { id: tab.id, windowId: tab.windowId, title: tab.title, url: tab.url } });
      return;
    }
    case 'get_active_tab': {
      const tab = await getActiveUserTab(params);
      reply(id, true, tab ? { title: tab.title, url: tab.url, id: tab.id, windowId: tab.windowId } : null);
      return;
    }
    // Workspace del LLM: pestañas propias, agrupadas y etiquetadas, separadas
    // de las del usuario. Ver background/llm-workspace.js.
    case 'workspace_open': {
      try {
        const tab = await AuroraLlmWorkspace.abrir(
          params?.owner, params?.url, { activar: Boolean(params?.activate) });
        // Espera de carga acotada: devolver el título ya resuelto le ahorra al
        // modelo una llamada extra para saber si aterrizó donde quería.
        const limite = Math.max(2000, Math.min(30000, Number(params?.timeout_ms) || 15000));
        await new Promise(resolve => {
          const fin = setTimeout(listo, limite);
          function listo() {
            clearTimeout(fin);
            try { chrome.tabs.onUpdated.removeListener(alCambiar); } catch (_) {}
            resolve();
          }
          function alCambiar(id, info) { if (id === tab.id && info.status === 'complete') listo(); }
          chrome.tabs.onUpdated.addListener(alCambiar);
        });
        let final = tab;
        try { final = await chrome.tabs.get(tab.id); } catch (_) {}
        reply(id, true, {
          tabId: final.id, url: final.url || params?.url,
          title: final.title || '', owner: AuroraLlmWorkspace.normalizar(params?.owner),
          grouped: AuroraLlmWorkspace.soportaGrupos(),
        });
      } catch (error) {
        reply(id, false, null, error?.message || String(error));
      }
      return;
    }
    // Sólo sobre pestañas del propio workspace: el LLM no inspecciona ni
    // manipula lo que el usuario tiene abierto. Es la misma guarda de
    // workspace_close, aplicada a leer y actuar.
    case 'page_scroll':
    case 'page_move':
    case 'page_hover':
    case 'page_key':
    case 'page_navigate':
    case 'page_history':
    case 'page_wait':
    case 'page_screenshot':
    case 'page_click_xy':
    case 'page_snapshot':
    case 'page_zoom':
    case 'page_act': {
      const tabId = Number(params?.tab_id ?? params?.tabId);
      try {
        const propia = await AuroraLlmWorkspace.esPropia(params?.owner, tabId);
        if (!propia) {
          const modo = await _ensureUserTabAccess();
          const autorizada = modo === 'allow'
            || (modo === 'ask' && _hasExplicitUserTabGrant(params?.owner, tabId));
          if (!autorizada) {
            const pista = modo === 'workspace'
              ? 'Aurora está configurada para no tocar tus pestañas (Ajustes → Permisos de ejecución → Acceso a tus pestañas).'
              : 'usa aurora.tabs.list y vuelve a intentarlo con ese tab_id';
            reply(id, false, null, `la pestaña ${tabId} no está autorizada; ${pista}`);
            return;
          }
        }
        if (cmd === 'page_scroll') {
          const sx = Number(params?.x), sy = Number(params?.y);
          reply(id, true, await AuroraPageAgent.scrollear(
            tabId, Number.isFinite(sx) ? sx : 400, Number.isFinite(sy) ? sy : 300,
            Number(params?.dx) || 0, Number(params?.dy) || 0));
        } else if (cmd === 'page_move') {
          reply(id, true, await AuroraPageAgent.mover(
            tabId, Number(params?.x), Number(params?.y)));
        } else if (cmd === 'page_hover') {
          const salida = await AuroraPageAgent.hover(tabId, {
            idx: params?.idx == null ? null : Number(params.idx),
            ref: String(params?.ref || ''),
            firmaEsperada: params?.firma || null,
            expectedNodeId: params?.expectedNodeId || null,
            expectedUrl: params?.expectedUrl || null,
            expectedLabel: params?.expectedLabel,
            expectedHref: params?.expectedHref,
          });
          reply(id, Boolean(salida?.ok), salida, salida?.ok ? null : salida?.error);
        } else if (cmd === 'page_key') {
          const modoKeys = await _ensureBrowserKeysMode();
          reply(id, true, await AuroraPageAgent.tecla(
            tabId, String(params?.key || ''), Array.isArray(params?.modifiers) ? params.modifiers : [], params?.aprobado === true, modoKeys));
        } else if (cmd === 'page_zoom') {
          reply(id, true, await AuroraPageAgent.zoom(tabId, params?.factor));
        } else if (cmd === 'page_navigate') {
          const salida = await AuroraPageAgent.navegar(tabId, params?.url);
          reply(id, Boolean(salida?.ok), salida, salida?.ok ? null : 'navigation_timeout');
        } else if (cmd === 'page_history') {
          const salida = await AuroraPageAgent.historial(tabId, params?.action);
          reply(id, Boolean(salida?.ok), salida, salida?.ok ? null : 'navigation_timeout');
        } else if (cmd === 'page_wait') {
          const salida = await AuroraPageAgent.esperar(tabId, {
            kind: String(params?.kind || 'load'),
            value: String(params?.value || ''),
            timeoutMs: Number(params?.timeout_ms) || 10000,
          });
          reply(id, Boolean(salida?.ok), salida, salida?.ok ? null : 'wait_timeout');
        } else if (cmd === 'page_screenshot') {
          reply(id, true, await AuroraPageAgent.capturar(tabId));
        } else if (cmd === 'page_click_xy') {
          const x = Number(params?.x), y = Number(params?.y);
          if (!Number.isFinite(x) || !Number.isFinite(y)) {
            reply(id, false, null, 'x e y son obligatorios'); return;
          }
          // Se mira ANTES de clickear: una coordenada no dice qué hay debajo,
          // y sin esto el modo visión perdería el gate de irreversibles.
          const inspected = await AuroraPageAgent.queHayEnImagen(tabId, x, y);
          const bajo = inspected?.bajo || { hay: false };
          if (bajo.riesgoso && !params?.aprobado) {
            reply(id, false, { bajo, x, y, css: inspected?.css, ratio: inspected?.ratio }, `en (${x},${y}) hay un elemento irreversible: `
              + `<${bajo.tag}> ${JSON.stringify(bajo.texto)}. Usá la tool que pide aprobación humana.`);
            return;
          }
          const click = await AuroraPageAgent.clicEn(tabId, x, y, bajo, params?.aprobado === true);
          reply(id, click?.ok === true, { bajo, x, y, ...click }, click?.ok ? null : click?.error);
        } else if (cmd === 'page_snapshot') {
          reply(id, true, await AuroraPageAgent.snapshot(tabId));
        } else {
          const salida = await AuroraPageAgent.actuar(tabId, {
            idx: params?.idx == null ? null : Number(params.idx),
            ref: String(params?.ref || ''),
            accion: params?.accion === 'escribir' ? 'escribir' : 'clic',
            texto: String(params?.texto ?? ''),
            firmaEsperada: params?.firma || null,
            expectedNodeId: params?.expectedNodeId || null,
            expectedUrl: params?.expectedUrl || null,
            expectedLabel: params?.expectedLabel,
            expectedHref: params?.expectedHref,
            aprobado: params?.aprobado === true,
          });
          // Tras un clic la página puede navegar; el snapshot nuevo se lo
          // pide el modelo, pero le devolvemos la url para que sepa si se movió.
          reply(id, Boolean(salida?.ok), salida, salida?.ok ? null : salida?.error);
        }
      } catch (error) {
        reply(id, false, null, error?.message || String(error));
      }
      return;
    }
    case 'workspace_tabs': {
      try {
        const tabs = await AuroraLlmWorkspace.pestanasDe(params?.owner);
        reply(id, true, { owner: AuroraLlmWorkspace.normalizar(params?.owner), tabs });
      } catch (error) {
        reply(id, false, null, error?.message || String(error));
      }
      return;
    }
    case 'workspace_close': {
      try {
        // Apagar el indicador antes de cerrar: si la pestaña sobrevive por
        // cualquier motivo, no queda con el borde de "Aurora trabajando".
        const previas = await AuroraLlmWorkspace.pestanasDe(params?.owner);
        for (const t of previas) await AuroraPageAgent.apagarIndicador(t.tabId);
        const cerradas = await AuroraLlmWorkspace.cerrar(
          params?.owner, params?.tab_id ?? params?.tabId ?? null);
        reply(id, true, { cerradas });
      } catch (error) {
        reply(id, false, null, error?.message || String(error));
      }
      return;
    }
    // Trae una URL abriéndola de verdad en una pestaña de fondo. Un fetch plano
    // (curl/httpx) recibe el HTML sin ejecutar y sin sesión; acá renderiza el
    // JS y usa las cookies del usuario, que es la ventaja que tiene Aurora
    // sobre cualquier webfetch de servidor. La pestaña se cierra siempre.
    case 'web_fetch': {
      const url = String(params?.url || '').trim();
      if (!/^https?:\/\//i.test(url)) { reply(id, false, null, 'url http(s) requerida'); return; }
      try {
        const datos = await _conPestanaTemporal(url, params?.timeout_ms, () => ({
          titulo: document.title,
          url: location.href,
          contenido: (document.querySelector('article,main,[role="main"]')?.innerText
            || document.body?.innerText || '').trim().slice(0, 50000),
          metadata: {
            lang: document.documentElement.lang || '',
            description: document.querySelector('meta[name="description"]')?.content || '',
          },
        }));
        reply(id, true, datos);
      } catch (error) {
        reply(id, false, null, error?.message || String(error));
      }
      return;
    }
    // Búsqueda "como la haría un humano": abre el buscador en una pestaña y lee
    // los resultados del DOM. Por eso hereda la sesión y las preferencias del
    // usuario, y por eso también puede toparse con un captcha — el caller
    // decide si cae a otro proveedor.
    case 'web_search': {
      const query = String(params?.query || '').trim();
      if (!query) { reply(id, false, null, 'query vacía'); return; }
      const motor = String(params?.engine || 'duckduckgo').toLowerCase();
      const limite = Math.max(1, Math.min(20, Number(params?.limit) || 5));
      const url = motor === 'google'
        ? `https://www.google.com/search?q=${encodeURIComponent(query)}&num=${limite + 5}`
        : `https://duckduckgo.com/?q=${encodeURIComponent(query)}`;
      try {
        const datos = await _conPestanaTemporal(url, params?.timeout_ms, (max) => {
          const limpio = href => {
            try {
              const u = new URL(href, location.href);
              // Google envuelve los links en /url?q=…
              if (u.pathname === '/url') return u.searchParams.get('q') || '';
              if (/^\/l\//.test(u.pathname)) return decodeURIComponent(u.searchParams.get('uddg') || '');
              return /^https?:$/.test(u.protocol) ? u.href : '';
            } catch (_) { return ''; }
          };
          const esRuido = href => !href
            || /(^|\.)(google|duckduckgo)\.[a-z.]+\/(search|preferences|settings|policies|support|imgres)/i.test(href)
            || /accounts\.google\.|duckduckgo\.com\/?$/i.test(href);
          const vistos = new Set();
          const salida = [];
          for (const h of document.querySelectorAll('h1 a[href], h2 a[href], h3 a[href], a[href] h3')) {
            const a = h.tagName === 'A' ? h : h.closest('a[href]');
            const href = limpio(a?.getAttribute('href') || '');
            if (esRuido(href) || vistos.has(href)) continue;
            vistos.add(href);
            const contenedor = a.closest('[data-testid="result"], li[data-layout], div.g, article, li') || a.parentElement;
            const titulo = (a.innerText || a.textContent || '').trim();
            let desc = '';
            if (contenedor) {
              desc = (contenedor.innerText || '').replace(titulo, '').trim().split('\n')
                .filter(l => l.trim().length > 40)[0] || '';
            }
            if (!titulo) continue;
            salida.push({ title: titulo.slice(0, 300), url: href, description: desc.slice(0, 500) });
            if (salida.length >= max) break;
          }
          return { resultados: salida, titulo: document.title, url: location.href };
        }, [limite]);
        reply(id, true, { ...datos, engine: motor });
      } catch (error) {
        reply(id, false, null, error?.message || String(error));
      }
      return;
    }
    case 'tabs_list': {
      const all = await chrome.tabs.query({});
      const tabs = all.filter(t => t.url?.startsWith('http')).map(t => ({
        id: t.id, windowId: t.windowId, groupId: t.groupId, title: t.title || '',
        url: t.url || '', favicon: t.favIconUrl || '', active: t.active, lastAccessed: t.lastAccessed || 0,
      }));
      _grantExplicitUserTabs(params?.owner, tabs);
      reply(id, true, { tabs, grantTtlMs: EXPLICIT_USER_TAB_GRANT_MS });
      return;
    }
    case 'tabs_restore': {
      for (const t of (params.tabs || [])) if (t.url) await chrome.tabs.create({ url: t.url, active: false });
      reply(id, true, { restored: (params.tabs || []).length });
      return;
    }
    case 'spawn_ai_grid': {
      if (!chrome.system?.display) { reply(id, false, null, 'chrome.system.display no disponible'); return; }
      const displays = await chrome.system.display.getInfo();
      const primary = displays.find(d => d.isPrimary) || displays[0];
      if (!primary) { reply(id, false, null, 'sin info de pantalla'); return; }
      const area = primary.workArea;
      const existingGridState = await chrome.storage.local.get('aurora_ai_grid_windows');
      const existingGridWindows = Array.isArray(existingGridState?.aurora_ai_grid_windows)
        ? existingGridState.aurora_ai_grid_windows : [];
      if (existingGridWindows.length) {
        reply(id, false, null, 'window_layout_already_open');
        return;
      }
      const requestedTabIds = [...new Set((Array.isArray(params?.tabIds) ? params.tabIds : [])
        .map(value => Number(value)).filter(value => Number.isInteger(value) && value > 0))].slice(0, 16);

      if (requestedTabIds.length) {
        const sources = [];
        for (const tabId of requestedTabIds) {
          try {
            const tab = await chrome.tabs.get(tabId);
            const sourceWindow = await chrome.windows.get(tab.windowId, { populate: false });
            sources.push({ tab, sourceWindow });
          } catch (_) {}
        }
        if (!sources.length) { reply(id, false, null, 'ninguna pestaña de misión sigue disponible'); return; }
        const n = sources.length;
        const aspect = area.width / area.height;
        const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * aspect))));
        const rows = Math.max(1, Math.ceil(n / cols));
        const winWidth = Math.floor(area.width / cols);
        const winHeight = Math.floor(area.height / rows);
        const created = [];
        for (let i = 0; i < sources.length; i++) {
          const { tab, sourceWindow } = sources[i];
          const col = i % cols;
          const row = Math.floor(i / cols);
          const win = await chrome.windows.create({
            tabId: tab.id, type: 'normal', focused: false,
            left: area.left + col * winWidth, top: area.top + row * winHeight,
            width: winWidth, height: winHeight,
          });
          created.push({
            mode: 'existing-tab', windowId: win.id, tabId: tab.id,
            originalWindowId: tab.windowId, originalIndex: tab.index, originalActive: !!tab.active,
            originalBounds: {
              left: sourceWindow.left, top: sourceWindow.top,
              width: sourceWindow.width, height: sourceWindow.height,
            },
            url: tab.url || '',
            name: tab.title || String(params?.label || '') || tab.url || `tab ${tab.id}`,
          });
        }
        await chrome.storage.local.set({ aurora_ai_grid_windows: created });
        reply(id, true, { created, mode: 'mission-tabs', cols, rows, displayWidth: area.width, displayHeight: area.height });
        return;
      }

      const FIXED_AI_URLS = [
        'https://chatgpt.com/', 'https://gemini.google.com/app', 'https://claude.ai/new',
        'https://chat.qwen.ai/', 'https://grok.com/', 'https://www.perplexity.ai/',
        'https://www.kimi.com/', 'https://poe.com/', 'https://chat.deepseek.com/',
      ];
      const FIXED_AI_NAMES = ['ChatGPT', 'Gemini', 'Claude', 'Qwen', 'Grok', 'Perplexity', 'Kimi', 'Poe', 'DeepSeek'];
      let historyByHost = {};
      try {
        await _ensureToken();
        const r = await fetch(AURORA + '/db/llm/history?slot=sniffer', { headers: _hdrs() });
        const rows = r.ok ? await r.json() : [];
        for (const row of (rows || [])) historyByHost[row.ai_id] = row.url;
      } catch (_) { }
      const restoredUrls = FIXED_AI_URLS.map(base => {
        try { return historyByHost[new URL(base).host] || base; } catch { return base; }
      });
      const n = FIXED_AI_URLS.length;
      const aspect = area.width / area.height;
      const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * aspect))));
      const rows = Math.max(1, Math.ceil(n / cols));
      const urls = restoredUrls.slice(0, cols * rows);
      const winWidth = Math.floor(area.width / cols);
      const winHeight = Math.floor(area.height / rows);
      const created = [];
      for (let i = 0; i < urls.length; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const win = await chrome.windows.create({
          url: urls[i], type: 'normal', focused: false,
          left: area.left + col * winWidth, top: area.top + row * winHeight,
          width: winWidth, height: winHeight,
        });
        created.push({ windowId: win.id, url: urls[i], name: FIXED_AI_NAMES[i] || urls[i] });
      }
      await chrome.storage.local.set({ aurora_ai_grid_windows: created });
      reply(id, true, { created, mode: 'providers', cols, rows, displayWidth: area.width, displayHeight: area.height });
      return;
    }
    case 'close_ai_grid': {
      const { aurora_ai_grid_windows: created } = await chrome.storage.local.get('aurora_ai_grid_windows');
      const replacements = new Map();
      let restored = 0;
      let closed = 0;
      const entries = created || [];
      for (const w of entries.filter(item => item?.mode === 'existing-tab').sort((a, b) => Number(a.originalIndex || 0) - Number(b.originalIndex || 0))) {
        try {
          let targetWindowId = replacements.get(w.originalWindowId) || w.originalWindowId;
          let targetExists = true;
          try { await chrome.windows.get(targetWindowId); } catch (_) { targetExists = false; }
          if (!targetExists) {
            const bounds = w.originalBounds || {};
            const restoredWindow = await chrome.windows.create({
              tabId: w.tabId, focused: false,
              left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height,
            });
            targetWindowId = restoredWindow.id;
            replacements.set(w.originalWindowId, targetWindowId);
          } else {
            try { await chrome.tabs.move(w.tabId, { windowId: targetWindowId, index: Number(w.originalIndex) || 0 }); }
            catch (_) { await chrome.tabs.move(w.tabId, { windowId: targetWindowId, index: -1 }); }
          }
          if (w.originalActive) await chrome.tabs.update(w.tabId, { active: true }).catch(() => {});
          restored += 1;
        } catch (_) {}
      }
      for (const w of entries.filter(item => item?.mode !== 'existing-tab')) {
        try { await chrome.windows.remove(w.windowId); closed += 1; } catch (_) {}
      }
      await chrome.storage.local.remove('aurora_ai_grid_windows');
      reply(id, true, { closed, restored });
      return;
    }
    case 'ai_grid_status': {
      const { aurora_ai_grid_windows: created } = await chrome.storage.local.get('aurora_ai_grid_windows');
      const alive = [];
      for (const w of (created || [])) {
        try { await chrome.windows.get(w.windowId); alive.push(w); } catch (_) { }
      }
      if (alive.length !== (created || []).length) {
        if (alive.length) await chrome.storage.local.set({ aurora_ai_grid_windows: alive });
        else await chrome.storage.local.remove('aurora_ai_grid_windows');
      }
      reply(id, true, { windows: alive, open: alive.length > 0, mode: alive[0]?.mode === 'existing-tab' ? 'mission-tabs' : 'providers' });
      return;
    }
    case 'close_ai_grid_window': {
      const winId = Number(params.windowId);
      if (!Number.isInteger(winId)) { reply(id, false, null, 'falta windowId'); return; }
      const { aurora_ai_grid_windows: created } = await chrome.storage.local.get('aurora_ai_grid_windows');
      const current = (created || []).find(w => w.windowId === winId);
      let rest = (created || []).filter(w => w.windowId !== winId);
      if (current?.mode === 'existing-tab') {
        try {
          let targetWindowId = current.originalWindowId;
          let targetExists = true;
          try { await chrome.windows.get(targetWindowId); } catch (_) { targetExists = false; }
          if (!targetExists) {
            const bounds = current.originalBounds || {};
            const restoredWindow = await chrome.windows.create({
              tabId: current.tabId, focused: false,
              left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height,
            });
            targetWindowId = restoredWindow.id;
            rest = rest.map(w => w.originalWindowId === current.originalWindowId ? { ...w, originalWindowId: targetWindowId } : w);
          } else {
            try { await chrome.tabs.move(current.tabId, { windowId: targetWindowId, index: Number(current.originalIndex) || 0 }); }
            catch (_) { await chrome.tabs.move(current.tabId, { windowId: targetWindowId, index: -1 }); }
          }
          if (current.originalActive) await chrome.tabs.update(current.tabId, { active: true }).catch(() => {});
        } catch (_) {}
      } else if (current) {
        try { await chrome.windows.remove(winId); } catch (_) {}
      }
      if (rest.length) await chrome.storage.local.set({ aurora_ai_grid_windows: rest });
      else await chrome.storage.local.remove('aurora_ai_grid_windows');
      reply(id, true, { windows: rest, restored: current?.mode === 'existing-tab' });
      return;
    }
    case 'clipboard_read': {
      const response = await clipboardViaOffscreen('read');
      reply(id, true, { text: String(response.text || '') });
      return;
    }
    case 'inspect_forms': {
      const tab = await getActiveUserTab(params);
      if (!tab) { reply(id, false, null, 'no tab'); return; }
      const res = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [params.vesperOrigin || ''],
        func: expectedOrigin => {
          if (expectedOrigin && location.origin !== expectedOrigin) throw new Error('The page changed before inspection.');
          const forms = [...document.querySelectorAll('form')].map((form, index) => ({
            selector: form.id ? `#${CSS.escape(form.id)}` : `form:nth-of-type(${index + 1})`,
            fields: [...form.querySelectorAll('input:not([type="hidden"]),textarea,select')].map(field => {
              const label = field.id ? document.querySelector(`label[for="${CSS.escape(field.id)}"]`)?.textContent?.trim() : '';
              return {
                type: field.type || field.tagName.toLowerCase(), name: field.name || '', id: field.id || '',
                label: (label || field.placeholder || field.name || field.id || '').slice(0, 80),
                required: !!field.required,
                selector: field.id ? `#${CSS.escape(field.id)}` : (field.name ? `[name="${CSS.escape(field.name)}"]` : ''),
              };
            }),
          }));
          return { title: document.title, url: location.href, forms };
        },
      });
      reply(id, true, res[0]?.result || { forms: [] });
      return;
    }
    case 'fill_form_commit': {
      const tab = await getActiveUserTab(params);
      if (!tab) { reply(id, false, null, 'no tab'); return; }
      const res = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [String(params.form_selector || ''), params.data || {}, params.vesperOrigin || ''],
        func: (formSelector, values, expectedOrigin) => {
          if (expectedOrigin && location.origin !== expectedOrigin) {
            return { ok: false, error: 'The page changed before the form operation.' };
          }
          const form = formSelector ? document.querySelector(formSelector) : document.querySelector('form');
          if (!form) return { ok: false, error: 'No se encontró formulario' };
          const filled = [], missing = [];
          for (const [key, value] of Object.entries(values)) {
            const escaped = CSS.escape(key);
            const field = form.querySelector(`[name="${escaped}"]`) || form.querySelector(`#${escaped}`);
            if (!field || expectedOrigin && (field.type === 'password' || field.type === 'file')) { missing.push(key); continue; }
            const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
              : field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(field, String(value)); else field.value = String(value);
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
            filled.push(key);
          }
          return { ok: true, filled, missing, submitted: false };
        },
      });
      const result = res[0]?.result || { ok: false, error: 'sin resultado' };
      reply(id, !!result.ok, result, result.error || null);
      return;
    }
    case 'meeting_snapshot': {
      const tab = await getActiveUserTab(params);
      if (!tab) { reply(id, false, null, 'no tab'); return; }
      const res = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [params.vesperOrigin || ''],
        func: expectedOrigin => {
          if (expectedOrigin && location.origin !== expectedOrigin) throw new Error('The page changed before capture.');
          const text = document.body?.innerText || '';
          const participants = [...document.querySelectorAll('[data-participant-id], [aria-label*="participant" i], [aria-label*="Participante" i]')]
            .map(el => (el.innerText || el.getAttribute('aria-label') || '').trim())
            .filter(Boolean)
            .slice(0, 80);
          return {
            titulo: document.title,
            url: location.href,
            plataforma: location.hostname,
            participantes: [...new Set(participants)],
            transcript: text.slice(0, 60000),
            chat: '',
          };
        },
      });
      reply(id, true, res[0]?.result || null);
      return;
    }
    case 'price_extract': {
      const tab = await getActiveUserTab(params);
      if (!tab) { reply(id, false, null, 'no tab'); return; }
      const res = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [params.vesperOrigin || ''],
        func: expectedOrigin => {
          if (expectedOrigin && location.origin !== expectedOrigin) throw new Error('The page changed before extracting the price.');
          const text = document.body?.innerText || '';
          const match = text.match(/(?:US\$|\$|S\/\.?|€)\s?([0-9]+(?:[.,][0-9]{2})?)/);
          const priceText = match?.[0] || '';
          const precio = match ? Number(match[1].replace(',', '.')) : null;
          return {
            titulo: document.title,
            url: location.href,
            precio,
            moneda: priceText.startsWith('€') ? 'EUR' : priceText.startsWith('S') ? 'PEN' : 'USD',
            stock: /out of stock|sin stock|agotado/i.test(text) ? 'out' : 'unknown',
            raw_price: priceText,
          };
        },
      });
      reply(id, true, res[0]?.result || null);
      return;
    }
    case 'capture_youtube': {
      const tab = await getActiveUserTab(params);
      if (!tab) { reply(id, false, null, 'no tab'); return; }
      if (params.vesperOrigin && new URL(tab.url).origin !== params.vesperOrigin) {
        reply(id, false, null, 'The page changed before capture.'); return;
      }
      if (!tab.url?.includes('youtube.com/watch')) { reply(id, false, null, 'not-youtube'); return; }

      const requestedType = params.type || 'withoutTimestamps';
      const normalizedType = ({ metadata: 'pageNoTranscript', comments: 'commentsOnly' })[requestedType] || requestedType;
      const needsTranscript = ['withTimestamps', 'withoutTimestamps', 'markdown', 'fullPage'].includes(normalizedType);
      if (needsTranscript) {
        try {
          const preflight = await inspectYouTubeTranscript(tab.id);
          if (preflight.ready && !preflight.transcriptAvailable) {
            reply(id, false, {
              tabId: tab.id,
              windowId: tab.windowId,
              videoId: preflight.videoId,
              transcriptAvailable: false,
            }, 'Este video no tiene transcripcion disponible.');
            return;
          }
        } catch (_) {
        }
      }

      const sendWithTimeout = (t, m, ms = 25000) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('YouTube extractor timeout')), ms);
        chrome.tabs.sendMessage(t, m, (r) => {
          clearTimeout(timer);
          const err = chrome.runtime.lastError;
          if (err) reject(new Error(err.message));
          else resolve(r);
        });
      });

      let result;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          result = await sendWithTimeout(tab.id, { action: 'extractData', type: requestedType });
          if (result && (result.success || result.content)) break;
          throw new Error(result?.error || 'Content script no respondio');
        } catch (err) {
          const missingReceiver = /Receiving end does not exist|Could not establish connection/i.test(err.message || '');
          if (attempt < 1 && missingReceiver) {
            try {
              await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ['content-scripts/yt-captures.js'],
              });
            } catch (_) {}
            await new Promise(r => setTimeout(r, 300));
            continue;
          }
          reply(id, false, { tabId: tab.id, windowId: tab.windowId }, err.message);
          return;
        }
      }
      const payload = result && typeof result === 'object'
        ? { title: tab.title, url: tab.url, ...result, tabId: tab.id, windowId: tab.windowId }
        : result;
      if (params.vesperOrigin) {
        const current = await chrome.tabs.get(tab.id);
        if (!current.url || new URL(current.url).origin !== params.vesperOrigin) {
          reply(id, false, null, 'The page changed during capture.'); return;
        }
      }
      reply(id, !!(result && (result.success || result.content)), payload || null, result?.error || null);
      return;
    }
    case 'debug_tab_info': {
      const tabId = Number(params.tabId);
      if (!Number.isInteger(tabId)) { reply(id, false, null, 'tabId inválido'); return; }
      try {
        const tab = await chrome.tabs.get(tabId);
        reply(id, true, { url: tab.url || '', title: tab.title || '' });
      } catch (error) {
        reply(id, false, null, error?.message || String(error));
      }
      return;
    }
    case 'debug_attach': {
      const tabId = Number(params.tabId);
      if (!Number.isInteger(tabId)) { reply(id, false, null, 'tabId inválido'); return; }
      const result = await AuroraDebugCapture.attach(tabId);
      reply(id, result.ok, { alreadyAttached: !!result.alreadyAttached }, result.error || null);
      return;
    }
    case 'debug_detach': {
      const tabId = Number(params.tabId);
      if (!Number.isInteger(tabId)) { reply(id, false, null, 'tabId inválido'); return; }
      const result = await AuroraDebugCapture.detach(tabId);
      reply(id, result.ok, {}, result.error || null);
      return;
    }
    case 'debug_eval': {
      const tabId = Number(params.tabId);
      if (!Number.isInteger(tabId)) { reply(id, false, null, 'tabId inválido'); return; }
      const result = await AuroraDebugCapture.evaluate(tabId, String(params.code || ''));
      reply(id, result.ok, result.ok ? { value: result.value } : null, result.error || null);
      return;
    }
    case 'cdp_deliver': {
      // Transporte CDP al iframe de un proveedor, sin depender de su foco.
      // urlFragment identifica el iframe (ej. 'gemini.google.com').
      // Ver deml/docs/ideas/cdp-transport.md
      // Sin tabId: se adjunta directo al target del iframe (el sidepanel no es
      // una tab, ver el encabezado de cdp-deliver.js).
      const result = await AuroraCdpDeliver.deliver({
        urlFragment: String(params.urlFragment || ''),
        op: String(params.op || ''),
        payload: params.payload,
        targetUrl: String(params.targetUrl || ''),
        targetId: params.targetId ? String(params.targetId) : null,
        tabId: Number.isInteger(params.tabId) ? params.tabId : null,
        paneId: String(params.paneId || ''),
      });
      const { ok, error, ...detalle } = result;
      reply(id, ok, ok ? detalle : null, error || null);
      return;
    }
    case 'provider_rpc': {
      // Transporte exclusivo del falso RPC de Pi. A diferencia de
      // `cdp_deliver`, este comando NO acepta tabId/targetId ni hace fallback
      // por host: primero resuelve una sesión embebida administrada por AI
      // Chat y después entrega siempre por su paneId estable.
      const providerId = String(params.providerId || '').trim().toLowerCase();
      const paneId = String(params.paneId || '').trim();
      const op = String(params.op || '').trim();
      if (!providerId || !paneId || !op) {
        reply(id, false, null, 'provider_rpc requiere providerId, paneId y op');
        return;
      }
      try {
        const endpoint = await AuroraEndpointRegistry.resolve({
          providerId, paneId, surface: 'assistant-cloud', requireComposer: false,
          surfaceInstanceId: params.surfaceInstanceId || undefined,
        });
        if (endpoint.mode !== 'embedded' || endpoint.surface !== 'assistant-cloud') {
          throw new Error('provider_rpc sólo admite iframes assistant-cloud administrados');
        }
        if (String(endpoint.paneId || '') !== paneId || String(endpoint.providerId || '') !== providerId) {
          throw new Error('la identidad del endpoint no coincide con el binding solicitado');
        }
        let urlFragment = '';
        try { urlFragment = new URL(String(endpoint.conversationKey || '')).hostname; } catch (_) {}
        if (!urlFragment) throw new Error('el endpoint embebido todavía no publicó una URL válida');
        if (op === 'resolve') {
          reply(id, true, { endpoint: {
            endpointId: endpoint.endpointId, providerId, paneId,
            surface: endpoint.surface, mode: endpoint.mode,
            conversationKey: endpoint.conversationKey, state: endpoint.state,
          } });
          return;
        }
        const result = await AuroraCdpDeliver.deliver({
          urlFragment, op, payload: params.payload,
          targetUrl: String(endpoint.conversationKey || ''), paneId,
          surfaceInstanceId: endpoint.surfaceInstanceId || '',
        });
        const { ok, error, ...detalle } = result || {};
        reply(id, ok === true, ok === true ? {
          ...detalle,
          endpoint: { endpointId: endpoint.endpointId, providerId, paneId,
            surface: endpoint.surface, mode: endpoint.mode },
        } : null, error || 'provider_rpc falló');
      } catch (error) {
        reply(id, false, null, error?.message || String(error));
      }
      return;
    }
    case 'debug_eval_background': {
      // chrome.debugger no soporta adjuntarse a la propia service worker
      // (probado en vivo: "No background page with given id" — el target
      // extensionId de chrome.debugger es de la era Manifest V2, no aplica a
      // service workers de MV3) y eval() plano choca con el CSP de
      // extension_pages, que MV3 no deja relajar. No hay reemplazo hoy.
      reply(id, false, null, 'context=background no soportado: chrome.debugger no puede adjuntarse a la service worker y el CSP de MV3 bloquea eval directo acá.');
      return;
    }
    default:
      reply(id, false, null, `cmd desconocido: ${cmd}`);
  }
}

chrome.alarms.create(EXT_WS_WATCHDOG_ALARM, { periodInMinutes: 0.5 });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[VESPER_SESSION_STORAGE_KEY]) return;
  if (changes[VESPER_SESSION_STORAGE_KEY].newValue) stopLegacyExtWs();
  else void connectExtWs({ reason: 'vesper_unpaired' }).catch(() => {});
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name !== EXT_WS_WATCHDOG_ALARM) return;
  const healthy = _extWs?.readyState === WebSocket.OPEN
    && Date.now() - Math.max(_extWsLastPongAt, _extWsLastRxAt) < EXT_WS_STALE_MS;
  if (!healthy && _extWs) try { _extWs.close(4003, 'watchdog'); } catch (_) {}
  connectExtWs({ force: !healthy, reason: 'watchdog' }).catch(() => {});
});
connectExtWs({ reason: 'worker_boot' }).catch(() => {});

// Los adapters MAIN declarados en manifest sobreviven las navegaciones SPA y
// sólo exponen primitivas semánticas para Runtime.evaluate. No reinyectar aquí
// provider-lifecycle/relay-core/cloud-relay: esos módulos instalaban loops DOM
// autoritativos y recreaban la arquitectura híbrida que CDP reemplazó.


function classifyTab(url) {
  if (!url) return { tipo: 'desconocido', esYoutube: false, esVideo: false };
  if (url.includes('youtube.com/watch')) return { tipo: 'youtube-video', esYoutube: true, esVideo: true };
  if (url.includes('youtube.com')) return { tipo: 'youtube', esYoutube: true, esVideo: false };
  if (/meet\.google\.com|teams\.microsoft\.com|zoom\.us/.test(url)) return { tipo: 'meeting', esYoutube: false, esVideo: false };
  if (/cart|checkout|product|item|dp\//i.test(url)) return { tipo: 'commerce', esYoutube: false, esVideo: false };
  return { tipo: 'web', esYoutube: false, esVideo: false };
}

// onActivated y onUpdated(status:'complete') disparan para el MISMO cambio
// real de tab (activar, después terminar de cargar) -- sin esto cada click en
// una conversación mandaba el mismo payload 2-3 veces al WS, a runtime y por
// HTTP a /ext/tab-change.
let _lastNotifiedTabChangeKey = '';
async function notifyTabChange(tabId, windowIdHint = null) {
  try {
    let tab;
    let windowId = Number.isInteger(windowIdHint) ? windowIdHint : null;
    if (tabId) {
      const changed = await chrome.tabs.get(tabId);
      windowId = changed.windowId;
      tab = _isUserTab(changed) ? changed : await getActiveUserTab({ windowId });
    } else {
      tab = await getActiveUserTab(Number.isInteger(windowId) ? { windowId } : {});
    }
    const browserInstanceId = await getBrowserInstanceId();
    const payload = tab && _isUserTab(tab)
      ? {
          tabId: tab.id, windowId: tab.windowId, browserInstanceId,
          url: tab.url, title: tab.title || '', favicon: tab.favIconUrl || '',
          ts: Date.now(), ...classifyTab(tab.url),
        }
      : {
          tabId: null, windowId, browserInstanceId,
          url: '', title: '', favicon: '', ts: Date.now(),
          tipo: 'sin-pagina', esYoutube: false, esVideo: false,
        };
    // ts siempre difiere; el resto es lo que en verdad identifica "cambió de
    // verdad" -- comparar sin él es lo que dedupea onActivated vs onUpdated.
    const { ts: _ts, ...stable } = payload;
    const key = JSON.stringify(stable);
    if (key === _lastNotifiedTabChangeKey) return;
    _lastNotifiedTabChangeKey = key;
    if (_extWs && _extWs.readyState === 1) {
      _extWs.send(JSON.stringify({ type: 'EXT_TAB_CHANGE', data: payload }));
    }
    // Notifica a las superficies Aurora en tiempo real (incluidos cambios de
    // Split View). Home hará una única lectura agrupada; no necesita polling.
    chrome.runtime.sendMessage({ type: 'AURORA_BROWSER_TABS_CHANGED', data: payload }).catch(() => {});
    fetch(AURORA + '/ext/tab-change', {
      method: 'POST',
      headers: _hdrs(),
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch (_) {}
}

// Tabs reales creadas desde Aurora todavía pueden estar en la portada del
// proveedor. La marca vive por tabId (no por URL ni por proveedor), de modo
// que nunca puede capturar por accidente otra conversación abierta.
const _auroraCreatedAiTabs = new Map();

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId).then(tab => {
    if (_isUserTab(tab)) return _sessionMemory.rememberTab(tab);
  }).catch(() => {});
  notifyTabChange(tabId);
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.active) {
    if (_isUserTab(tab)) _sessionMemory.rememberTab(tab).catch(() => {});
    notifyTabChange(tabId);
  }
});
chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
  _auroraCreatedAiTabs.delete(tabId);
  _cancelVigiliaTab(tabId, 'tab_removed');
  _sessionMemory.forgetTab(tabId).catch(() => {});
  if (!removeInfo?.isWindowClosing) notifyTabChange(null, removeInfo?.windowId).catch(() => {});
});
chrome.windows.onRemoved.addListener(windowId => {
  _sessionMemory.forgetWindow(windowId).catch(() => {});
});

const _GENERIC_PATHS = new Set(['/', '/app', '/app/']);

function _isGenericUrl(url) {
  try {
    const { pathname } = new URL(url);
    if (_GENERIC_PATHS.has(pathname) || pathname === '') return true;
    return pathname.split('/').filter(Boolean).length === 0;
  } catch { return true; }
}


function _isUserTab(tab) {
  return Number.isInteger(tab?.id) && /^https?:\/\//.test(tab.url || '');
}

function _routingContext(input = {}) {
  const nested = input?.__auroraContext && typeof input.__auroraContext === 'object'
    ? input.__auroraContext : {};
  return {
    ...nested,
    tabId: input.tabId ?? input.tab_id ?? nested.tabId ?? null,
    windowId: input.windowId ?? input.window_id ?? nested.windowId ?? null,
  };
}

async function _preferredSurfaceContext() {
  const snapshot = await _loadWorkspaceSurface().catch(() => null);
  const instances = Object.entries(snapshot?.instances || {})
    .map(([surfaceInstanceId, state]) => ({ surfaceInstanceId, ...state }))
    .filter(state => state.phase !== 'pagehide' && Number.isInteger(state.windowId))
    .sort((a, b) => Number(b.focused) - Number(a.focused) || Number(b.seen_at || 0) - Number(a.seen_at || 0));
  return instances[0] || null;
}

// Abre url en una pestaña de fondo, corre `func` adentro y cierra SIEMPRE,
// aunque el script falle o la página nunca termine de cargar. Sin el finally,
// una web colgada te deja pestañas huérfanas acumulándose.
async function _conPestanaTemporal(url, timeoutMs, func, args = []) {
  const limite = Math.max(3000, Math.min(60000, Number(timeoutMs) || 20000));
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await new Promise(resolve => {
      let listo = false;
      const terminar = () => { if (!listo) { listo = true; cleanup(); resolve(); } };
      const alCambiar = (tabId, info) => { if (tabId === tab.id && info.status === 'complete') terminar(); };
      const temporizador = setTimeout(terminar, limite);
      function cleanup() {
        clearTimeout(temporizador);
        try { chrome.tabs.onUpdated.removeListener(alCambiar); } catch (_) {}
      }
      chrome.tabs.onUpdated.addListener(alCambiar);
      // Puede haber cargado antes de que alcancemos a escuchar.
      chrome.tabs.get(tab.id).then(t => { if (t?.status === 'complete') terminar(); }).catch(terminar);
    });
    // Un respiro para el render del cliente; sin esto los SPA devuelven vacío.
    await new Promise(r => setTimeout(r, 600));
    const res = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args });
    return res?.[0]?.result ?? null;
  } finally {
    try { await chrome.tabs.remove(tab.id); } catch (_) {}
  }
}

async function getActiveUserTab(input = {}) {
  const context = _routingContext(input);
  const memoryContext = { ...context };
  const explicitTabId = context.tabId == null ? null : Number(context.tabId);
  let windowId = context.windowId == null ? null : Number(context.windowId);

  if (Number.isInteger(explicitTabId) && explicitTabId >= 0) {
    const explicit = await chrome.tabs.get(explicitTabId).catch(() => null);
    if (!_isUserTab(explicit)) throw new Error(`tabId ${explicitTabId} no es una pestaña web disponible`);
    if (Number.isInteger(windowId) && explicit.windowId !== windowId) {
      throw new Error(`tabId ${explicitTabId} no pertenece a windowId ${windowId}`);
    }
    await _sessionMemory.rememberTab(explicit, memoryContext);
    return explicit;
  }

  let surfaceTarget = memoryContext.surfaceInstanceId
    ? await _sessionMemory.getSurfaceTab(memoryContext.surfaceInstanceId) : null;
  if (!Number.isInteger(windowId) && Number.isInteger(surfaceTarget?.windowId)) {
    windowId = surfaceTarget.windowId;
  }

  if (!Number.isInteger(windowId)) {
    const preferred = await _preferredSurfaceContext();
    if (Number.isInteger(preferred?.windowId)) {
      windowId = preferred.windowId;
      if (!memoryContext.surfaceInstanceId) memoryContext.surfaceInstanceId = preferred.surfaceInstanceId;
      if (!memoryContext.surface) memoryContext.surface = preferred.surface;
      if (!memoryContext.browserInstanceId) memoryContext.browserInstanceId = preferred.browserInstanceId;
      surfaceTarget = memoryContext.surfaceInstanceId
        ? await _sessionMemory.getSurfaceTab(memoryContext.surfaceInstanceId) : null;
    }
  }
  memoryContext.windowId = windowId;

  if (Number.isInteger(windowId)) {
    const [active] = await chrome.tabs.query({ active: true, windowId });
    if (_isUserTab(active)) {
      await _sessionMemory.rememberTab(active, memoryContext);
      return active;
    }
    if (Number.isInteger(surfaceTarget?.tabId) && surfaceTarget.windowId === windowId) {
      const remembered = await chrome.tabs.get(surfaceTarget.tabId).catch(() => null);
      if (_isUserTab(remembered) && remembered.windowId === windowId) return remembered;
      await _sessionMemory.forgetTab(surfaceTarget.tabId);
    }
    const windowTarget = await _sessionMemory.getWindowTab(windowId);
    if (Number.isInteger(windowTarget?.tabId)) {
      const remembered = await chrome.tabs.get(windowTarget.tabId).catch(() => null);
      if (_isUserTab(remembered) && remembered.windowId === windowId) {
        await _sessionMemory.rememberTab(remembered, memoryContext);
        return remembered;
      }
      await _sessionMemory.forgetTab(windowTarget.tabId);
    }
    const candidates = (await chrome.tabs.query({ windowId }))
      .filter(_isUserTab)
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    if (candidates[0]) {
      await _sessionMemory.rememberTab(candidates[0], memoryContext);
      return candidates[0];
    }
    return null;
  }

  const normalWindows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  if (normalWindows.length === 1) return getActiveUserTab({ ...input, windowId: normalWindows[0].id });
  const focused = normalWindows.find(win => win.focused);
  const focusedActive = focused?.tabs?.find(tab => tab.active && _isUserTab(tab));
  if (focusedActive) {
    await _sessionMemory.rememberTab(focusedActive, memoryContext);
    return focusedActive;
  }
  throw new Error('Hay varias ventanas de navegador: falta windowId o tabId para elegir la página');
}

async function captureVisibleUserTab(tab, options = { format: 'png' }) {
  const [visible] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (visible?.id !== tab.id) {
    throw new Error(`La pestaña ${tab.id} ya no está visible en windowId ${tab.windowId}; actualiza el contexto antes del screenshot`);
  }
  const ownerWindow = await chrome.windows.get(tab.windowId);
  if (!ownerWindow.focused) {
    throw new Error(`windowId ${tab.windowId} no está enfocada; screenshot visible cancelado sin cambiar el foco`);
  }
  let timer = null;
  try {
    return await Promise.race([
      chrome.tabs.captureVisibleTab(tab.windowId, options),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('screenshot visible timeout (5s)')), 5000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name?.startsWith('aurora_surface:')) {
    const [, surface, instanceId] = port.name.split(':');
    port.onDisconnect.addListener(() => {
      _recordWorkspaceSurface({ surface, instanceId, phase: 'pagehide', visible: false, focused: false, ts: Date.now() })
        .catch(error => console.warn('[BG] surface disconnect record:', error?.message || String(error)));
    });
    return;
  }
  if (port.name === 'proxy-fetch') {
    port.onMessage.addListener(async (msg) => {
      if (msg.type !== 'PROXY_FETCH') return;
      const key = msg.key || ('pf_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
      const url = AURORA + msg.path;
      const opts = {
        method: msg.method || 'POST',
        headers: { 'Content-Type': 'application/json' },
      };
      if (msg.body) opts.body = JSON.stringify(msg.body);
      try {
        const r = await fetch(url, opts);
        const d = await r.json();
        await chrome.storage.local.set({ [key]: { ok: true, data: d } });
        try { port.postMessage({ ok: true, data: d }); } catch {}
      } catch (err) {
        await chrome.storage.local.set({ [key]: { ok: false, error: err.message } });
        try { port.postMessage({ ok: false, error: err.message }); } catch {}
      }
    });
  }
});

const _vigiliaProgressRuns = new Map();
const _vigiliaExecutions = new Map();
const _vigiliaStaleRecovery = new Map();
const _cloudAskRuns = globalThis.__auroraCloudAskRuns ||= new Map();
const _auroraSessionEpochs = new Map();
const _auroraStoppedSessions = new Map();

function _auroraSessionKey(owner = {}) {
  const pane = String(owner.paneId || '').trim();
  if (pane) return `pane:${pane}`;
  const channel = String(owner.channelId || '').trim();
  if (channel) return `channel:${channel}`;
  const tabId = owner.tabId == null ? null : Number(owner.tabId);
  const frameId = owner.frameId == null ? 0 : Number(owner.frameId);
  if (Number.isInteger(tabId)) return `tab:${tabId}:${Number.isInteger(frameId) ? frameId : 0}`;
  const href = String(owner.href || owner.targetUrl || '').trim();
  return href ? `url:${href}` : 'session:unknown';
}

function _auroraSessionEpoch(owner = {}) {
  return Number(_auroraSessionEpochs.get(_auroraSessionKey(owner)) || 0);
}

function _auroraBumpSessionEpoch(owner = {}, reason = 'changed') {
  const key = _auroraSessionKey(owner);
  const epoch = _auroraSessionEpoch(owner) + 1;
  _auroraSessionEpochs.set(key, epoch);
  return { key, epoch, reason };
}

function _auroraRunAlive(run) {
  return Boolean(run && !run.controller?.signal?.aborted
    && Number(run.epoch || 0) === _auroraSessionEpoch(run.owner || {}));
}

// La entrega CDP (attach de imágenes, feedback) no acepta AbortSignal. Sin este
// race, pulsar Stop mientras una imagen se sube por CDP no cortaba nada: el
// await seguía colgado hasta el timeout interno de deliver. El race deja que
// Stop devuelva el control ya; la entrega real puede terminar sola después.
function _auroraRaceRunAbort(run, promise) {
  const signal = run?.controller?.signal;
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve({ ok: false, aborted: true, error: 'aurora_session_stopped' });
  return Promise.race([
    promise,
    new Promise(resolve => signal.addEventListener(
      'abort',
      () => resolve({ ok: false, aborted: true, error: 'aurora_session_stopped' }),
      { once: true },
    )),
  ]);
}

const _VIGILIA_STALE_HEALTH_INTERVAL_MS = 5000;
const _VIGILIA_STALE_RECOVERY_COOLDOWN_MS = 120000;

function _vigiliaStaleRecoveryKey(owner = {}) {
  return _auroraSessionKey(owner);
}

async function _vigiliaRecoverStaleProviderPane(owner, health) {
  if (!health?.staleCandidate) return { ok: false, skipped: true, reason: 'not_stale' };
  const key = _vigiliaStaleRecoveryKey(owner);
  const now = Date.now();
  const previous = _vigiliaStaleRecovery.get(key) || {};
  if (now - Number(previous.recoveredAt || 0) < _VIGILIA_STALE_RECOVERY_COOLDOWN_MS) {
    return { ok: false, skipped: true, reason: 'recovery_cooldown' };
  }
  const url = String(health.href || owner.href || '').trim();
  if (!/^https?:\/\/(?:chatgpt\.com|chat\.openai\.com)\//i.test(url)) {
    return { ok: false, skipped: true, reason: 'not_chatgpt_url' };
  }
  _vigiliaStaleRecovery.set(key, {
    detectedAt: Number(previous.detectedAt || now), recoveredAt: now,
    href: url, attempts: Number(previous.attempts || 0) + 1,
  });
  const message = {
    type: 'AURORA_CLOUD_STALE_RECOVERY',
    paneId: String(owner.paneId || ''),
    surface: String(owner.surface || 'assistant-cloud'),
    surfaceInstanceId: String(owner.surfaceInstanceId || ''),
    channelId: String(owner.channelId || ''),
    url,
    reason: 'chatgpt_stale_cooldown',
    preserveConversation: true,
  };
  try {
    const response = await chrome.runtime.sendMessage(message);
    _bgMark('chatgpt_stale_recovery_requested', {
      paneId: message.paneId, url, response: response?.ok === true,
    });
    return response?.ok === true ? response : { ok: false, error: 'stale_recovery_not_acknowledged' };
  } catch (error) {
    _bgMark('chatgpt_stale_recovery_failed', error?.message || String(error));
    return { ok: false, error: error?.message || String(error) };
  }
}

function _auroraSameSession(a = {}, b = {}) {
  return _auroraSessionKey(a) === _auroraSessionKey(b);
}

function _auroraMarkSessionStopped(owner = {}, reason = 'user_stop') {
  const bumped = _auroraBumpSessionEpoch(owner, reason);
  _auroraStoppedSessions.set(bumped.key, { epoch: bumped.epoch, reason, stoppedAt: Date.now() });
  void _auroraPersistSupervisorState().catch(() => {});
  return bumped;
}

function _auroraSessionStopped(owner = {}) {
  return _auroraStoppedSessions.has(_auroraSessionKey(owner));
}

function _auroraClearSessionStop(owner = {}) {
  const changed = _auroraStoppedSessions.delete(_auroraSessionKey(owner));
  if (changed) void _auroraPersistSupervisorState().catch(() => {});
  return changed;
}

function _vigiliaSessionKey(msg = {}, sender = {}) {
  // A recovered auto-continue watch has no sender. Use its explicit origin
  // before falling back to an anonymous key, otherwise one tab gets two loops.
  const tabId = sender?.tab?.id ?? msg?.origen?.tabId ?? msg?.owner?.tabId ?? msg?.tabId ?? 'tab?';
  const frameId = sender?.frameId ?? msg?.origen?.frameId ?? msg?.owner?.frameId ?? msg?.frameId ?? 0;
  const instance = msg?.origen?.instancia || msg?.owner?.instancia || 'document';
  return `${tabId}:${frameId}:${instance}`;
}

function _cancelVigiliaTab(tabId, reason = 'tab_removed') {
  for (const [key, run] of _vigiliaExecutions) {
    if (Number(run.tabId) !== Number(tabId)) continue;
    try { run.controller.abort(new DOMException(reason, 'AbortError')); } catch (_) {}
    _vigiliaExecutions.delete(key);
  }
  for (const watch of [..._vigiliaCdpWatchers.values()]) {
    if (watch?.owner?.tabId !== tabId) continue;
    _vigiliaStopCdpWatch(watch, reason, { release: false });
  }
}

function _vigiliaVisualArgs(args) {
  const value = args && typeof args === 'object' ? args : {};
  const short = field => typeof value[field] === 'string'
    ? value[field].slice(0, 600) : value[field];
  return {
    path: short('path') || '',
    command: short('command') || '',
    cmd: short('cmd') || '',
    to: short('to') || '',
    contentSize: typeof value.content === 'string' ? value.content.length : 0,
  };
}

function _emitVigiliaProgress(msg, sender, phase, detail = {}) {
  const requestId = String(msg.id || msg.requestId || '');
  if (!requestId) return;
  const previous = _vigiliaProgressRuns.get(requestId) || {};
  const startedAt = previous.startedAt || Date.now();
  const previousOrigin = previous.origin || {};
  const origin = {
    ...previousOrigin,
    ...(msg.origen || {}),
    tabId: sender?.tab?.id ?? previousOrigin.tabId ?? null,
    windowId: sender?.tab?.windowId ?? previousOrigin.windowId ?? null,
    frameId: sender?.frameId ?? previousOrigin.frameId ?? null,
  };
  const run = {
    startedAt,
    origin,
    toolName: previous.toolName || msg.tool || detail.tool || 'tool',
    args: previous.args || _vigiliaVisualArgs(msg.args),
    phase,
    detail: { ...detail },
    updatedAt: Date.now(),
  };
  _vigiliaProgressRuns.set(requestId, run);
  const payload = {
    type: 'AURORA_AGENTIC_PROGRESS',
    requestId,
    phase,
    toolName: run.toolName,
    args: run.args,
    origin,
    elapsedMs: Date.now() - startedAt,
    update: detail.update || '',
    detail: { ...detail },
    ts: Date.now(),
  };
  try { chrome.runtime.sendMessage(payload).catch(() => {}); } catch (_) {}
  const targetTabId = Number(origin.tabId);
  if (Number.isInteger(targetTabId)) {
    const targetFrameId = Number(origin.frameId);
    const options = Number.isInteger(targetFrameId) && targetFrameId >= 0
      ? { frameId: targetFrameId } : undefined;
    try { chrome.tabs.sendMessage(targetTabId, payload, options).catch(() => {}); } catch (_) {}
  }
  if (['completed', 'delivered', 'error', 'cancelled'].includes(phase)) {
    _vigiliaProgressRuns.delete(requestId);
  }
}

// Varias tools en un mismo mensaje: `msg.tools` = [{id?, tool, args}]. Corren
// individualmente; lecturas contiguas pueden ejecutarse juntas. `msg.rejected`
// son los objetos que el parser no pudo aceptar ({n, error}): no se ejecutan,
// sólo se reportan en el resultado agregado.
function _vigiliaToolsSpec(msg = {}) {
  if (!Array.isArray(msg.tools)) return null;
  const tools = msg.tools;
  // Mantener en sync con VIGILIA_LIMITES en content-scripts/vigilia/limites.js
  // (validador). No se importa ese archivo acá: un importScripts nuevo puede
  // abortar TODO el service worker en un restart de MV3.
  const MAX_TOOLS = 64;
  if (!tools.length || tools.length > MAX_TOOLS) {
    return { error: `a message takes 1 to ${MAX_TOOLS} tools` };
  }
  const seen = new Set();
  const normalized = [];
  for (let index = 0; index < tools.length; index++) {
    const item = tools[index];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: `invalid tool at index ${index}` };
    }
    const tool = String(item.tool || '').trim();
    const id = String(item.id || `tool-${index + 1}`).trim();
    const hasArgs = Object.prototype.hasOwnProperty.call(item, 'args');
    const hasArguments = Object.prototype.hasOwnProperty.call(item, 'arguments');
    if (hasArgs && hasArguments) {
      return { error: `tool ${id || index} contains both args and arguments` };
    }
    const candidateArgs = hasArgs ? item.args : item.arguments;
    const childArgs = candidateArgs && typeof candidateArgs === 'object' && !Array.isArray(candidateArgs)
      ? candidateArgs : {};

    if (!tool) return { error: `invalid tool name at index ${index}` };
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(id) || seen.has(id)) {
      return { error: `invalid or duplicate tool id: ${id || index}` };
    }
    seen.add(id);
    normalized.push({ id, tool, args: childArgs });
  }
  const rejected = (Array.isArray(msg.rejected) ? msg.rejected : [])
    .filter(item => item && typeof item === 'object')
    .map(item => ({ n: Number(item.n) || 0, error: String(item.error || 'invalid tool JSON').slice(0, 2000) }));
  return { tools: normalized, rejected };
}

// El recordatorio de continuación lo agrega el backend (src/vigilia/router.py
// _continuacion): en éxito manda un latido compacto "[Aurora Extension:on]";
// en error, el aviso largo "[Aurora Extension message: continue the original
// task...". Ambos arrancan con el mismo prefijo -- alcanza con anclar ahí
// para que varias tools en un mensaje no repitan el recordatorio una vez por
// cada una; se separa acá y se reañade UNA sola vez.
const _VIGILIA_CONTINUATION_RE = /\n\n\[Aurora Extension\b/;

function _vigiliaSplitFeedback(value) {
  const text = String(value || '');
  const match = _VIGILIA_CONTINUATION_RE.exec(text);
  if (!match) return { body: text.trimEnd(), continuation: '' };
  return {
    body: text.slice(0, match.index).trimEnd(),
    continuation: text.slice(match.index + 2).trim(),
  };
}

function _vigiliaRequestIds(parentId, lista = null) {
  const root = String(parentId || '').trim();
  if (!root) return [];
  if (!lista) return [root];
  return lista.tools.map(child => `${root}:${child.id}`);
}

const _vigiliaRecentHistory = [];
const _vigiliaRecentHistoryLimit = 5;

function _vigiliaCreateToolsTelemetry(lista) {
  if (!lista) return null;
  return {
    children: lista.tools.map(child => ({
      id: child.id,
      tool: child.tool,
      state: 'pending',
      startedAt: null,
      endedAt: null,
      ok: null,
      kind: null,
      error: null,
    })),
  };
}

function _vigiliaUpdateToolState(run, child, state, result = null) {
  const telemetry = run?.tools;
  if (!telemetry) return;
  const current = telemetry.children.find(item => item.id === child.id);
  if (!current) return;
  const now = Date.now();
  current.state = state;
  if (state === 'executing' && !current.startedAt) current.startedAt = now;
  if (['completed', 'error', 'cancelled'].includes(state)) current.endedAt = now;
  if (result) {
    current.ok = result.ok !== false && result.kind !== 'tool_error';
    current.kind = result.kind || null;
    current.error = result.error || null;
  }
}

function _vigiliaExecutionSnapshot(run, now = Date.now()) {
  const progress = _vigiliaProgressRuns.get(run.requestId) || null;
  const owner = run.owner || {};
  return {
    requestId: run.requestId,
    tool: run.tool,
    requestIds: [...(run.requestIds || [])],
    startedAt: Number(run.startedAt || progress?.startedAt || now),
    elapsedMs: Math.max(0, now - Number(run.startedAt || progress?.startedAt || now)),
    phase: progress?.phase || 'executing',
    updatedAt: progress?.updatedAt || run.startedAt || now,
    owner: {
      browserInstanceId: owner.browserInstanceId || null,
      windowId: Number.isInteger(owner.windowId) ? owner.windowId : null,
      tabId: Number.isInteger(owner.tabId) ? owner.tabId : null,
      frameId: Number.isInteger(owner.frameId) ? owner.frameId : null,
      surface: owner.surface || null,
      surfaceInstanceId: owner.surfaceInstanceId || null,
      paneId: owner.paneId || null,
      provider: owner.provider || owner.adapter || null,
      instancia: owner.instancia || null,
    },
    progress: progress ? {
      toolName: progress.toolName,
      args: progress.args,
      detail: progress.detail || {},
    } : null,
    tools: run.tools ? {
      children: run.tools.children.map(child => ({ ...child })),
    } : null,
  };
}

function _vigiliaRecordRecentHistory(run, phase, detail = {}, now = Date.now()) {
  if (!run?.requestId) return null;
  const snapshot = _vigiliaExecutionSnapshot(run, now);
  const entry = {
    requestId: snapshot.requestId,
    tool: snapshot.tool,
    phase: String(phase || snapshot.phase || 'completed'),
    startedAt: snapshot.startedAt,
    endedAt: now,
    durationMs: Math.max(0, now - Number(snapshot.startedAt || now)),
    owner: { ...snapshot.owner },
    update: String(detail?.update || '').slice(0, 300),
    tools: snapshot.tools ? {
      children: snapshot.tools.children.map(child => ({
        id: child.id,
        tool: child.tool,
        state: child.state,
        ok: child.ok,
        kind: child.kind,
        error: child.error ? String(child.error).slice(0, 200) : null,
      })),
    } : null,
  };
  const existing = _vigiliaRecentHistory.findIndex(item => item.requestId === entry.requestId);
  if (existing >= 0) _vigiliaRecentHistory.splice(existing, 1);
  _vigiliaRecentHistory.unshift(entry);
  if (_vigiliaRecentHistory.length > _vigiliaRecentHistoryLimit) {
    _vigiliaRecentHistory.length = _vigiliaRecentHistoryLimit;
  }
  return entry;
}

function _vigiliaControlCancelAuthorization(run, context = {}) {
  const surface = String(context.surface || '');
  const surfaceInstanceId = String(context.surfaceInstanceId || '');
  const browserInstanceId = String(context.browserInstanceId || '');
  if (!['sidepanel', 'newtab', 'standalone'].includes(surface)
      || !surfaceInstanceId || !browserInstanceId) {
    return { ok: false, error: 'invalid_control_center_context' };
  }
  if (String(run?.owner?.browserInstanceId || '') !== browserInstanceId) {
    return { ok: false, error: 'execution belongs to another browser instance' };
  }
  return { ok: true };
}

async function _auroraControlWriteAuthorization(context = {}) {
  const surface = String(context.surface || '');
  const surfaceInstanceId = String(context.surfaceInstanceId || '');
  const browserInstanceId = String(context.browserInstanceId || '');
  if (!['sidepanel', 'newtab', 'standalone'].includes(surface)
      || !surfaceInstanceId || !browserInstanceId) {
    return { ok: false, error: 'invalid_control_center_context' };
  }
  if (browserInstanceId !== await getBrowserInstanceId()) {
    return { ok: false, error: 'control center belongs to another browser instance' };
  }
  return { ok: true };
}

async function _auroraControlSnapshot() {
  const now = Date.now();
  const endpoints = await AuroraEndpointRegistry.list();
  const identities = await AuroraControlIdentities.load();
  const executions = [..._vigiliaExecutions.values()].map(run => _vigiliaExecutionSnapshot(run, now));
  const byPhysical = new Map();
  for (const execution of executions) {
    const tabId = execution.owner?.tabId;
    const frameId = execution.owner?.frameId ?? 0;
    if (Number.isInteger(tabId)) byPhysical.set(`${tabId}:${frameId}`, execution);
  }
  const nodes = endpoints.map(endpoint => {
    const physical = `${endpoint.tabId}:${Number(endpoint.frameId || 0)}`;
    const available = !['offline', 'discarded', 'frozen'].includes(endpoint.state);
    return {
      endpoint: { ...endpoint },
      identity: AuroraControlIdentities.resolve(endpoint, identities),
      execution: available ? (byPhysical.get(physical) || null) : null,
    };
  });
  const attached = new Set(nodes.map(node => node.execution?.requestId).filter(Boolean));
  const orphanExecutions = executions.filter(execution => !attached.has(execution.requestId));
  const problems = nodes.filter(node => ['offline', 'discarded', 'frozen'].includes(node.endpoint?.state)).length;
  return {
    version: 1,
    ts: now,
    summary: {
      endpoints: nodes.length,
      online: nodes.length - problems,
      working: executions.length,
      problems,
    },
    nodes,
    orphanExecutions,
    recentHistory: _vigiliaRecentHistory.map(entry => ({
      ...entry,
      owner: { ...(entry.owner || {}) },
      tools: entry.tools ? {
        children: entry.tools.children.map(child => ({ ...child })),
      } : null,
    })),
  };
}


// Chrome puede resolver localhost por IPv6 mientras Aurora escucha sólo en
// 127.0.0.1 (o viceversa). Las tools son idempotentes por requestId, así que
// ante un fallo DE TRANSPORTE es seguro reintentar el mismo request contra la
// otra identidad loopback. Nunca reintentamos respuestas HTTP válidas.
const _AURORA_HTTP_ORIGINS = Object.freeze(['http://localhost:7779', 'http://127.0.0.1:7779']);
let _auroraHttpOrigin = _AURORA_HTTP_ORIGINS[0];

async function _auroraFetchLocal(path, init = {}) {
  const ruta = String(path || '').startsWith('/') ? String(path) : `/${String(path || '')}`;
  const origins = [_auroraHttpOrigin, ..._AURORA_HTTP_ORIGINS.filter(value => value !== _auroraHttpOrigin)];
  const errores = [];
  for (const origin of origins) {
    try {
      const response = await fetch(`${origin}${ruta}`, init);
      _auroraHttpOrigin = origin;
      return response;
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      errores.push(`${origin}: ${error?.message || String(error)}`);
    }
  }
  throw new TypeError(`Aurora backend unreachable (${errores.join(' | ') || 'network error'})`);
}

// Aurora UI/UX for approvals is Vesper-exclusive: this only relays pending approvals to the extension widget.
function _vigiliaWatchApprovals(msg, sender) {
  if (msg.tool !== 'bash') return () => {};
  const command = String(msg.args?.command || '');
  let shown = '';
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      await _ensureToken();
      const r = await _auroraFetchLocal('/mcp/approvals', { headers: _hdrs() });
      if (!r.ok || stopped) return;
      const { pending = [] } = await r.json();
      const hit = pending.find(item => item.tool === 'bash' && item.arguments?.command === command);
      const id = hit?.id || '';
      if (id === shown) return;
      shown = id;
      _emitVigiliaProgress(msg, sender, 'approval', {
        update: hit ? 'approval required' : '',
        approval: hit ? { id, command, risk: hit.arguments?.risk || '' } : null,
      });
    } catch (_) {}
  };
  const timer = setInterval(tick, 1000);
  const limit = setTimeout(() => { stopped = true; clearInterval(timer); }, 100_000);
  return () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(limit);
    if (shown) _emitVigiliaProgress(msg, sender, 'approval', { approval: null });
  };
}

async function _vigiliaCancelBackend(requestIds = []) {
  const ids = [...new Set(requestIds.map(value => String(value || '').trim()).filter(Boolean))];
  if (!ids.length) return { ok: true, cancelled: [], not_running: [] };
  try {
    await _ensureToken();
    const r = await _auroraFetchLocal('/vigilia/cancelar', {
      method: 'POST', headers: _hdrs(), body: JSON.stringify({ requestIds: ids }),
    });
    if (!r.ok) return { ok: false, error: `Aurora respondió ${r.status}` };
    return await r.json();
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

// El content script no siempre sabe con qué proveedor está: se deduce del host
// de la pestaña que reportó, que es el dato fiable.
function _vigiliaProveedorDe(sender) {
  try {
    const host = new URL(sender?.tab?.url || sender?.url || '').hostname;
    return host.replace(/^www\./, '').split('.')[0] || null;
  } catch (_) { return null; }
}

// Fuego y olvido: anotar por qué falló una solicitud jamás debe demorar ni
// romper el ciclo de tools. Si Aurora no está, se pierde la línea y ya.
async function _vigiliaIncidencia(datos) {
  try {
    await _auroraFetchLocal('/vigilia/incidencia', {
      method: 'POST', headers: _hdrs(), body: JSON.stringify(datos || {}),
      signal: AbortSignal.timeout(4000),
    });
  } catch (_) {}
  return { ok: true };
}

async function _vigiliaMultipartRequest(path, body) {
  try {
    const r = await _auroraFetchLocal(`/vigilia/multipart/${path}`, {
      method: 'POST', headers: _hdrs(), body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return { ok: false, error: `Aurora respondió ${r.status}` };
    return await r.json();
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

// Un 401 acá puede ser el token en RAM quedando inválido -- backend
// reiniciado, sesión rotada, service worker recién despierto -- no
// necesariamente que no haya sesión activa. Antes de rendirse y mostrarle un
// error al modelo, se descarta el token y se reintenta UNA vez con uno
// fresco pedido a /db/usuarios/activo. Si esa sesión tampoco existe, el
// segundo 401 sí es real y se deja pasar tal cual.
async function _vigiliaEjecutarConReintento401(path, body, { signal } = {}) {
  await _ensureToken();
  let r = await _auroraFetchLocal(path, {
    method: 'POST', headers: _hdrs(), body: JSON.stringify(body), signal,
  });
  if (r.status === 401) {
    _bgMark('vigilia_401_retry', { path, tool: body?.tool || null });
    _auroraToken = null;
    await _ensureToken();
    r = await _auroraFetchLocal(path, {
      method: 'POST', headers: _hdrs(), body: JSON.stringify(body), signal,
    });
  }
  return r;
}

async function _vigiliaExecuteChild(child, { parentId, owner, controller, toolFormat }) {
  const childId = `${parentId}:${child.id}`;
  const r = await _vigiliaEjecutarConReintento401('/vigilia/ejecutar', {
    requestId: childId, tool: child.tool, args: child.args || {}, owner,
    toolFormat: child.toolFormat || toolFormat || null,
  }, { signal: controller.signal });
  if (!r.ok) {
    return {
      ok: false, kind: 'http',
      error: `Aurora respondió ${r.status}`,
      feedback: `[tool:${child.tool} ERROR · http ${r.status}]\nAurora rejected this child request.`,
    };
  }
  return await r.json();
}

// Tope del feedback agregado de varias tools. Sin esto, 64 hijos × ~200 KB c/u
// producían una sola string de ~12 MB que quedaba en RAM del SW + backend
// (30 min) + el DOM del proveedor. Un modelo tampoco puede digerir eso.
const VIGILIA_TOOLS_FEEDBACK_MAX = 120_000;
const VIGILIA_TOOL_RESULT_MAX = 24_000;

function _vigiliaClip(text, max) {
  const s = String(text || '');
  return s.length <= max ? s
    : s.slice(0, max) + `\n…(recortado, +${s.length - max} chars — pedí ese archivo/comando solo si lo necesitás)`;
}

function _vigiliaAggregateTools(spec, results) {
  let continuation = '';
  let anyError = false;
  // aurora.browser.screenshot (y cualquier otra tool que devuelva imagen)
  // marca su resultado individual con isImage/image -- eso vive en cada hijo
  // de /vigilia/ejecutar, pero se perdía acá al combinar todo en un solo
  // feedback de texto: un mensaje con un screenshot adentro nunca
  // adjuntaba nada, aunque la tool sí haya corrido bien.
  const images = [];
  const parts = results.map(({ child, result }) => {
    const split = _vigiliaSplitFeedback(result?.feedback || '');
    if (!continuation && split.continuation) continuation = split.continuation;
    const failed = result?.kind === 'tool_error' || result?.ok === false;
    anyError = anyError || failed;
    if (result?.isImage && result?.image) images.push(result.image);
    const body = split.body || (failed
      ? `[tool:${child.tool} ERROR · ${result?.kind || 'unknown'}]\n${result?.error || 'no details'}`
      : `[tool:${child.tool} OK]\n(no output)`);
    return `--- ${child.id} · ${child.tool} ---\n${_vigiliaClip(body, VIGILIA_TOOL_RESULT_MAX)}`;
  });
  // Los objetos que el parser rechazó no corrieron: se informan con su posición
  // en el mensaje (#n) para que el modelo reenvíe sólo esos.
  const rejected = Array.isArray(spec.rejected) ? spec.rejected : [];
  for (const { n, error } of rejected) {
    parts.push(`--- #${n} · not run ---\n${_vigiliaClip(`[tool-request ERROR]\n${error}`, VIGILIA_TOOL_RESULT_MAX)}`);
  }
  anyError = anyError || rejected.length > 0;
  const header = `[tools · ${results.length + rejected.length}${anyError ? ' · partial errors' : ''}]`;
  const suffix = continuation ? `\n\n${continuation}` : '';
  return {
    ok: true,
    kind: anyError ? 'tool_error' : 'tool_result',
    feedback: _vigiliaClip(`${header}\n\n${parts.join('\n\n')}`, VIGILIA_TOOLS_FEEDBACK_MAX) + suffix,
    images: images.length ? images : undefined,
    children: results.map(({ child, result }) => ({
      id: child.id,
      tool: child.tool,
      ok: result?.ok !== false && result?.kind !== 'tool_error',
      kind: result?.kind || null,
      error: result?.error || null,
    })),
  };
}


async function _vigiliaExecuteTools(spec, context) {
  const runChild = async child => {
    context.onChildState?.(child, 'executing');
    try {
      const result = await _vigiliaExecuteChild(child, context);
      const failed = result?.kind === 'tool_error' || result?.ok === false;
      context.onChildState?.(child, failed ? 'error' : 'completed', result);
      return { child, result };
    } catch (error) {
      if (context.controller.signal.aborted) {
        context.onChildState?.(child, 'cancelled', {
          ok: false, kind: 'cancelled', error: error?.message || String(error),
        });
        throw error;
      }
      const result = {
        ok: false, kind: 'red', error: error?.message || String(error),
        feedback: `[tool:${child.tool} ERROR · red]\n${error?.message || String(error)}`,
      };
      context.onChildState?.(child, 'error', result);
      return { child, result };
    }
  };
  // Cada hijo es una petición independiente, con su propio requestId.
  // Agrupar lecturas contiguas en paralelo reduce la latencia del agente;
  // escrituras, comandos y acciones de navegador conservan el orden porque
  // pueden depender del estado creado por una tool anterior.
  const soloLectura = new Set(['read', 'grep', 'find', 'ls',
    'aurora.browser.read', 'aurora.browser.screenshot', 'aurora.web.search']);
  const results = [];
  let reads = [];
  const flushReads = async () => {
    if (!reads.length) return;
    // Máximo ocho lecturas simultáneas, incluso en mensajes con 64 tools.
    for (let i = 0; i < reads.length; i += 8) {
      results.push(...await Promise.all(reads.slice(i, i + 8).map(runChild)));
    }
    reads = [];
  };
  for (const child of spec.tools) {
    if (soloLectura.has(child.tool)) reads.push(child);
    else { await flushReads(); results.push(await runChild(child)); }
  }
  await flushReads();
  return _vigiliaAggregateTools(spec, results);
}

function _vigiliaCdpTarget(owner = {}) {
  const tabId = Number.isInteger(owner.tabId) ? owner.tabId : null;
  const frameId = Number.isInteger(owner.frameId) ? owner.frameId : null;
  const topLevel = owner.topLevel === true
    || (owner.surface === 'tab' && (frameId === null || frameId === 0));
  return {
    urlFragment: String(owner.sitio || owner.provider || ''),
    targetUrl: String(owner.href || ''),
    tabId: topLevel && tabId !== null ? tabId : null,
    paneId: String(owner.paneId || ''),
  };
}

function _vigiliaPartirFeedback(texto, maximoInline) {
  const s = String(texto || '');
  // Un maximoInline de 0 significa que el relay no lo declaró: no se parte.
  const limite = Number(maximoInline) || 0;
  if (!limite || s.length <= limite) return [s];
  const presupuesto = Math.floor(limite * 0.78);
  const partes = [];
  let resto = s;
  while (resto.length > presupuesto) {
    let corte = presupuesto;
    const idx = resto.lastIndexOf('\n', corte);
    if (idx > Math.floor(presupuesto * 0.55)) corte = idx;
    partes.push(resto.slice(0, corte));
    resto = resto.slice(corte);
    if (resto.startsWith('\n')) resto = resto.slice(1);
  }
  if (resto || !partes.length) partes.push(resto);
  return partes;
}

function _vigiliaEnvolverParte(texto, indice, total) {
  const numero = indice + 1;
  const cabecera = `[AURORA MULTIPART · ${numero}/${total}]\n`;
  if (numero === total) return cabecera + texto;
  return cabecera + texto
    + '\n\n[Aurora: more parts remain. Do not analyze or use tools yet. Reply only: waiting]';
}

function _vigiliaEsAckWaiting(respuesta) {
  const lineas = String(respuesta || '')
    .split('\n').map(linea => linea.trim()).filter(Boolean);
  if (!lineas.length) return false;
  const ultima = lineas.at(-1)
    .replace(/^[-*#>\s]+/, '')
    .replace(/[.!…]+$/, '')
    .trim()
    .toLowerCase();
  return ultima === 'waiting';
}

async function _vigiliaEntregarParteMultipart(owner, requestId, parte, indice, total) {
  const target = _vigiliaCdpTarget(owner);
  const texto = _vigiliaEnvolverParte(parte, indice, total);
  return await globalThis.AuroraCdpDeliver.deliverFeedback({
    ...target, text: texto, requestId, internal: true,
  });
}

async function _vigiliaContinuarMultipartPendiente(estado, requestId) {
  if (!estado || estado.indice >= estado.partes.length - 1) return { ok: false, error: 'No hay más partes pendientes' };
  const mpKey = _vigiliaMultipartKey(estado.owner || {});
  const siguiente = estado.indice + 1;
  const entrega = await _vigiliaEntregarParteMultipart(
    estado.owner, requestId, estado.partes[siguiente], siguiente, estado.partes.length,
  );
  if (!entrega?.ok) {
    _vigiliaMultipartDeliveries.delete(mpKey);
    return { ok: false, error: entrega?.error || 'No se pudo enviar la siguiente parte' };
  }
  estado.indice = siguiente;
  if (siguiente >= estado.partes.length - 1) {
    _vigiliaMultipartDeliveries.delete(mpKey);
  }

  return { ok: true, parte: siguiente + 1, total: estado.partes.length };
}

async function _vigiliaCdpEstadoYTexto(owner) {
  const target = _vigiliaCdpTarget(owner);
  // Despertar el frame ANTES de leer: un iframe congelado no actualiza DOM
  // y las lecturas posteriores devuelven el estado viejo. La op 'despertar'
  // entra por OPS_DESPERTAR y sí activa el target antes del evaluate.
  await globalThis.AuroraCdpDeliver.deliver({ ...target, op: 'despertar' }).catch(() => {});
  // Usar 'read' en lugar de 'read_raw': lee SOLO el último turno del asistente,
  // no el mensaje que Aurora acaba de enviar. Si usamos read_raw, el propio
  // mensaje de usuario termina con "waiting" y el multipart avanza sin que
  // el modelo haya contestado.
  const [estado, raw] = await Promise.all([
    globalThis.AuroraCdpDeliver.deliver({ ...target, op: 'estado' }),
    globalThis.AuroraCdpDeliver.deliver({ ...target, op: 'read' }),
  ]);
  return { estado, raw };
}

const _vigiliaSteeringState = new Map(); // key -> { text, mode }
const _vigiliaPauseState = new Map(); // key -> boolean
const _vigiliaMultipartDeliveries = new Map(); // key -> { partes, indice, owner, target }

function _vigiliaPauseKey(owner = {}) {
  return String(owner.paneId || owner.channelId || owner.href || owner.tabId || '');
}

function _vigiliaEstaPausado(owner) {
  return _vigiliaPauseState.get(_vigiliaPauseKey(owner)) === true;
}

function _vigiliaSetPausa(owner, activa) {
  const key = _vigiliaPauseKey(owner);
  if (activa) _vigiliaPauseState.set(key, true);
  else _vigiliaPauseState.delete(key);
}

// Modo manual: cuando el retardo es -1, el ciclo espera aprobación explícita
// del usuario (botón Reprocesar) antes de ejecutar cada tool detectada.
const _vigiliaManualApproval = new Map(); // key -> { resolve, controller }

function _vigiliaWaitForManualApproval(owner, signal) {
  const key = _vigiliaPauseKey(owner);
  return new Promise((resolve, reject) => {
    const entry = { resolve, controller: null };
    _vigiliaManualApproval.set(key, entry);
    if (signal) {
      const onAbort = () => {
        _vigiliaManualApproval.delete(key);
        reject(new Error('manual_approval_aborted'));
      };
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
      entry.controller = { cleanup: () => signal.removeEventListener('abort', onAbort) };
    }
  });
}

function _vigiliaGrantManualApproval(owner) {
  const key = _vigiliaPauseKey(owner);
  const entry = _vigiliaManualApproval.get(key);
  if (!entry) return false;
  entry.controller?.cleanup?.();
  _vigiliaManualApproval.delete(key);
  entry.resolve(true);
  return true;
}

function _vigiliaCancelManualApproval(owner) {
  const key = _vigiliaPauseKey(owner);
  const entry = _vigiliaManualApproval.get(key);
  if (!entry) return false;
  entry.controller?.cleanup?.();
  _vigiliaManualApproval.delete(key);
  return true;
}

function _vigiliaMultipartKey(owner = {}) {
  return 'mp:' + String(owner.paneId || owner.channelId || owner.href || owner.tabId || '');
}

function _vigiliaSteeringKey(owner = {}) {
  return String(owner.paneId || owner.channelId || owner.href || owner.tabId || '');
}

function _vigiliaSteeringActual(owner) {
  return _vigiliaSteeringState.get(_vigiliaSteeringKey(owner)) || null;
}

function _vigiliaSetSteering(owner, text) {
  const key = _vigiliaSteeringKey(owner);
  if (!String(text || '').trim()) {
    _vigiliaSteeringState.delete(key);
    return null;
  }
  const entry = { text: String(text).trim(), mode: 'next_tool' };
  _vigiliaSteeringState.set(key, entry);
  return entry;
}

function _vigiliaConsumirSteering(owner) {
  const key = _vigiliaSteeringKey(owner);
  const entry = _vigiliaSteeringState.get(key) || null;
  _vigiliaSteeringState.delete(key);
  return entry;
}

async function _vigiliaDeliverCdp(result, msg, sender, owner, run = null) {
  if (run && !_auroraRunAlive(run)) return { ok: false, error: 'aurora_session_stopped' };
  let feedback = String(result?.feedback || '');
  if (!feedback || !globalThis.AuroraCdpDeliver?.deliverFeedback) {
    return { ok: false, error: feedback ? 'transporte CDP no disponible' : 'feedback vacío' };
  }

  // Adjuntar mensaje de steering si hay uno encolado para esta sesión.
  // Sólo se consume una vez, justo antes de entregar el resultado de esta tool.
  const steering = _vigiliaConsumirSteering(owner);
  if (steering?.text) {
    feedback += `

[User steering message]
user: ${steering.text}`;
    // Aurora Chat espera este flag para pasar de "queued" a "sent" (banner de
    // "N caracteres en cola" + el toggle resaltado). Sin esto el front nunca
    // se enteraba de que ya se consumió, y quedaba pegado en "queued" para
    // siempre — se veía como si el composer de steering se hubiera congelado.
    _emitVigiliaProgress(msg, sender, 'delivering', {
      steeringAttached: true, steeringChars: steering.text.length,
    });
  }
  const target = _vigiliaCdpTarget(owner);
  if (!target.tabId && !target.targetUrl) {
    return { ok: false, error: 'la sesión no publicó tabId ni href para CDP' };
  }
  _emitVigiliaProgress(msg, sender, 'delivering', { update: 'CDP background delivery' });
  const requestId = String(msg.id || '');
  const maximoInline = Number(owner?.maximoInline) || 0;
  // Relays que no publican maximoInline (p. ej. DeepSeek) llegan con 0:
  // _vigiliaPartirFeedback devuelve [texto] y NO se activa el multipart.
  const partes = _vigiliaPartirFeedback(feedback, maximoInline);
  if (partes.length <= 1) {
    return await globalThis.AuroraCdpDeliver.deliverFeedback({
      ...target,
      text: feedback,
      requestId,
      internal: true,
    });
  }

  const primera = await _vigiliaEntregarParteMultipart(owner, requestId, partes[0], 0, partes.length);
  if (!primera?.ok) return primera;

  // Guardar estado para poder continuar desde el botón ↻ si el multipart se atasca.
  const mpKey = _vigiliaMultipartKey(owner);
  _vigiliaMultipartDeliveries.set(mpKey, { partes, indice: 0, owner, target });


  for (let i = 1; i < partes.length; i += 1) {
    let confirmado = false;
    const limite = Date.now() + 120_000;
    while (Date.now() < limite) {
      if (run && !_auroraRunAlive(run)) return { ok: false, error: 'aurora_session_stopped' };
      const { estado, raw } = await _vigiliaCdpEstadoYTexto(owner).catch(() => ({
        estado: { ok: false }, raw: { ok: false },
      }));
      if (estado?.ok && estado.generando) {
        await _vigiliaPause(300);
        continue;
      }
      // raw.texto viene de op 'read' (último turno del asistente), pero en
      // algunos proveedores llega con prefijo de identidad: "## Gemini dijo"
      // o similar. Por eso no exigimos igualdad estricta: basta que la ÚLTIMA
      // línea semántica sea "waiting".
      if (raw?.ok && _vigiliaEsAckWaiting(String(raw.texto || ''))) {
        confirmado = true;
        break;
      }
      await _vigiliaPause(500);
    }
    if (!confirmado) {
      return {
        ok: false,
        error: 'multipart_waiting_timeout',
        via: 'cdp_multipart',
        multipart: { parte: i + 1, total: partes.length },
      };
    }
    if (run && !_auroraRunAlive(run)) return { ok: false, error: 'aurora_session_stopped' };
    const entrega = await _vigiliaEntregarParteMultipart(owner, requestId, partes[i], i, partes.length);
    if (!entrega?.ok) return entrega;
  }

  _vigiliaMultipartDeliveries.delete(_vigiliaMultipartKey(owner));

  return {
    ok: true,
    via: 'cdp_multipart',
    multipart: { parte: partes.length, total: partes.length },
  };
}

async function _vigiliaCancelarEstancados(owner, excepto = null) {
  const ahora = Date.now();
  const estancados = [..._vigiliaExecutions.values()].filter(run =>
    run.owner
    && Number(run.owner.tabId) === Number(owner.tabId)
    && String(run.owner.paneId || '') === String(owner.paneId || '')
    && String(run.requestId) !== String(excepto || ''),
  );
  if (!estancados.length) return 0;
  for (const run of estancados) {
    try { run.controller.abort(new DOMException('tool_estancada', 'AbortError')); } catch (_) {}
    await _vigiliaCancelBackend(run.requestIds).catch(() => {});
    const sessionKey = _vigiliaSessionKey(
      { id: run.requestId, tool: run.tool, owner: run.owner },
      { tab: { id: run.owner.tabId }, frameId: run.owner.frameId },
    );
    if (_vigiliaExecutions.get(sessionKey) === run) _vigiliaExecutions.delete(sessionKey);
    _emitVigiliaProgress(
      { id: run.requestId, tool: run.tool, owner: run.owner },
      { tab: { id: run.owner.tabId }, frameId: run.owner.frameId },
      'cancelled', { update: 'tool estancada cancelada' },
    );
  }
  await _auroraPersistSupervisorState();
  return estancados.length;
}

const _vigiliaDebugIndicatorRuns = new Map();

const _vigiliaPageIndicatorState = new Map();

function _vigiliaPageIndicatorKey(owner = {}) {
  return _auroraSessionKey(owner);
}

async function _vigiliaSendPageIndicator(owner = {}, message = {}) {
  const channelId = String(owner.channelId
    || (owner.surfaceInstanceId && owner.paneId ? `${owner.surfaceInstanceId}:${owner.paneId}` : '') || '');
  const full = {
    type: 'AURORA_VIGILIA_INDICATOR_STATE',
    ...message,
    channelId,
    paneId: String(owner.paneId || ''),
  };
  // Los iframes de panel (sidepanel / navigator multi-panel) no tienen un
  // tabId+frameId resoluble desde acá: se difunde por runtime y progreso-isolated
  // filtra por channelId (lee dataset.auroraRelaySurfaceContext). Una pestaña
  // normal sigue por la entrega dirigida de abajo (channelId vacío -> la acepta).
  if (channelId) {
    try { chrome.runtime.sendMessage(full).catch(() => {}); } catch (_) {}
  }
  const tabId = Number(owner.tabId);
  if (!Number.isInteger(tabId)) return { ok: Boolean(channelId), broadcastOnly: true, channelId };
  const frameId = Number.isInteger(Number(owner.frameId)) ? Number(owner.frameId) : 0;
  try {
    await chrome.tabs.sendMessage(tabId, full, { frameId });
    return { ok: true, tabId, frameId };
  } catch (error) {
    return { ok: Boolean(channelId), ignored: !channelId, error: error?.message || String(error), tabId, frameId };
  }
}

async function _vigiliaSetPageIndicator(owner = {}, kind = 'watch', payload = null) {
  const key = _vigiliaPageIndicatorKey(owner);
  const state = _vigiliaPageIndicatorState.get(key) || { watch: null, debug: null };
  state[kind] = payload;
  if (state.watch || state.debug) _vigiliaPageIndicatorState.set(key, state);
  else _vigiliaPageIndicatorState.delete(key);
  const activeKind = state.debug ? 'debug' : state.watch ? 'watch' : null;
  const activePayload = activeKind ? state[activeKind] : null;
  return _vigiliaSendPageIndicator(owner, activeKind ? {
    active: true,
    kind: activeKind,
    label: String(activePayload?.label || (activeKind === 'debug' ? 'Aurora ejecutando tool' : 'Aurora capturando este turno')),
    theme: activePayload?.theme || _currentAuroraThemeTokens(),
    turnScoped: true,
  } : { active: false, kind: '', label: '', turnScoped: true });
}

async function _vigiliaClearPageIndicator(owner = {}) {
  _vigiliaPageIndicatorState.delete(_vigiliaPageIndicatorKey(owner));
  return _vigiliaSendPageIndicator(owner, { active: false, kind: '', label: '', turnScoped: true });
}

async function _vigiliaShowDebugIndicator(owner = {}, label = 'Aurora: debugging') {
  await _auroraThemeTokensReady.catch(() => {});
  const target = _vigiliaCdpTarget(owner);
  if (!target.tabId && !target.paneId && !target.targetUrl) return { ok: false, error: 'debug indicator target missing' };
  const payload = {
    label: String(label || 'Aurora: debugging'),
    theme: _currentAuroraThemeTokens(),
  };
  void _vigiliaSetPageIndicator(owner, 'debug', payload);
  return globalThis.AuroraCdpDeliver?.deliver({
    ...target, op: 'debug_indicator', payload,
  }).catch(error => ({ ok: false, error: error?.message || String(error) }));
}

async function _vigiliaClearDebugIndicator(owner = {}) {
  const target = _vigiliaCdpTarget(owner);
  if (!target.tabId && !target.paneId && !target.targetUrl) return { ok: false, error: 'debug indicator target missing' };
  void _vigiliaSetPageIndicator(owner, 'debug', null);
  return globalThis.AuroraCdpDeliver?.deliver({
    ...target, op: 'debug_indicator_clear',
  }).catch(error => ({ ok: false, error: error?.message || String(error) }));
}

async function _vigiliaShowCdpWatchIndicator(owner = {}, label = 'Aurora: capturando') {
  await _auroraThemeTokensReady.catch(() => {});
  const target = _vigiliaCdpTarget(owner);
  if (!target.tabId && !target.paneId && !target.targetUrl) return { ok: false, error: 'watch indicator target missing' };
  const payload = {
    label: String(label || 'Aurora: capturando'),
    theme: _currentAuroraThemeTokens(),
  };
  void _vigiliaSetPageIndicator(owner, 'watch', payload);
  return globalThis.AuroraCdpDeliver?.deliver({
    ...target, op: 'debug_watch_indicator', payload,
  }).catch(error => ({ ok: false, error: error?.message || String(error) }));
}

async function _vigiliaRefreshThemeIndicators() {
  const tasks = [];
  for (const watch of _vigiliaCdpWatchers?.values?.() || []) {
    tasks.push(_vigiliaShowCdpWatchIndicator(
      watch.owner || {}, `Aurora: capturando ${String(watch.owner?.driver || watch.owner?.provider || '')}`,
    ));
  }
  for (const run of _vigiliaExecutions?.values?.() || []) {
    tasks.push(_vigiliaShowDebugIndicator(run.owner || {}, 'Aurora: debugging'));
  }
  await Promise.allSettled(tasks);
}

async function _vigiliaClearCdpWatchIndicator(owner = {}) {
  const target = _vigiliaCdpTarget(owner);
  if (!target.tabId && !target.paneId && !target.targetUrl) return { ok: false, error: 'watch indicator target missing' };
  void _vigiliaSetPageIndicator(owner, 'watch', null);
  const result = await globalThis.AuroraCdpDeliver?.deliver({
    ...target, op: 'debug_watch_indicator_clear',
  }).catch(error => ({ ok: false, error: error?.message || String(error) }));
  // El clear necesita una evaluación CDP y por eso puede renovar el lease una
  // última vez. Soltar inmediatamente evita que el banner nativo sobreviva al
  // watcher sólo porque se apagó su borde visual.
  await globalThis.AuroraCdpDeliver?.soltar?.(
    target.urlFragment, { tabId: target.tabId, paneId: target.paneId },
  ).catch(() => {});
  return result;
}

async function _vigiliaExecuteRequest(msg, sender, { deliverCdp = true, deliverImagesCdp = false, forceReplay = false, recoveryRecord = null } = {}) {
  if (msg && typeof msg === 'object'
      && !Object.prototype.hasOwnProperty.call(msg, 'args')
      && Object.prototype.hasOwnProperty.call(msg, 'arguments')) {
    msg = { ...msg, args: msg.arguments };
    delete msg.arguments;
  }
  const lista = _vigiliaToolsSpec(msg);

  if (lista?.error) return { ok: false, kind: 'invalid_request', error: lista.error };

  // Si hay un proceso anterior de la MISMA tab/pane atascado (una tool que
  // nunca llegó al backend), lo cancelamos antes de ejecutar la nueva.
  // Así se evita mandar dobles: la tool nueva asume el control completo.
  const ownerProvisional = {
    windowId: sender?.tab?.windowId ?? null,
    tabId: sender?.tab?.id ?? null,
    frameId: sender?.frameId ?? 0,
    ...(msg.origen || {}),
  };
  await _vigiliaCancelarEstancados(ownerProvisional, String(msg.id || ''));
  if (_auroraSessionStopped(ownerProvisional)) {
    return { ok: false, kind: 'cancelled', error: 'aurora_session_stopped' };
  }

  const sessionKey = _vigiliaSessionKey(msg, sender);
  const previous = _vigiliaExecutions.get(sessionKey);
  if (previous && !forceReplay) {
    return {
      ok: false, kind: 'session_busy',
      error: `Esta sesión ya ejecuta ${previous.tool || 'una tool'} (${previous.requestId}).`,
      feedback: `[tool:${msg.tool || 'tools'} ERROR · session busy]\n`
        + `Another tool (${previous.tool || 'unknown'}) is still running in this chat. `
        + 'Wait for its result before requesting a new tool; the previous one was NOT cancelled.',
    };
  }

  const controller = new AbortController();
  const owner = {
    browserInstanceId: null,
    windowId: sender?.tab?.windowId ?? null,
    tabId: sender?.tab?.id ?? null,
    frameId: sender?.frameId ?? 0,
    ...(msg.origen || {}),
  };
  const run = {
    controller, owner, tabId: owner.tabId,
    epoch: recoveryRecord ? Number(recoveryRecord.epoch || _auroraSessionEpoch(owner)) : _auroraSessionEpoch(owner),
    requestId: String(msg.id || ''), tool: lista ? `${lista.tools.length} tools` : msg.tool,
    requestIds: _vigiliaRequestIds(String(msg.id || ''), lista),
    startedAt: Date.now(),
    tools: _vigiliaCreateToolsTelemetry(lista),
  };
  run.durableRecord = run.requestId ? (recoveryRecord ? {
    ...recoveryRecord,
    requestId: run.requestId,
    requestIds: Array.isArray(recoveryRecord.requestIds) ? [...recoveryRecord.requestIds] : [...run.requestIds],
    owner: { ...owner },
    msg: { ...(recoveryRecord.msg || msg), id: run.requestId, origen: { ...((recoveryRecord.msg || msg).origen || {}), ...owner } },
    result: recoveryRecord.result && typeof recoveryRecord.result === 'object' ? { ...recoveryRecord.result } : recoveryRecord.result,
  } : {
    requestId: run.requestId,
    requestIds: [...run.requestIds],
    owner: { ...owner },
    epoch: run.epoch,
    startedAt: run.startedAt,
    serverRuntimeId: String(_auroraServerRuntimeId || ''),
    phase: 'captured',
    msg: {
      id: run.requestId,
      tool: String(msg.tool || ''),
      args: msg.args && typeof msg.args === 'object' ? msg.args : {},
      toolFormat: String(msg.toolFormat || ''),
      origen: { ...(msg.origen || {}) },
    },
    deliverCdp: deliverCdp === true,
    deliverImagesCdp: deliverImagesCdp === true,
    forceReplay: forceReplay === true,
    result: null,
    attachmentDone: false,
  }) : null;
    _vigiliaExecutions.set(sessionKey, run);
  if (run.requestId) _auroraRecoveredVigiliaRuns.delete(run.requestId);
  // El indicador pertenece a ESTA ejecución, no al watcher persistente. Una
  // pestaña puede seguir vigilada sin que Aurora esté ejecutando nada.
  const indicatorRunId = String(run.requestId || `${sessionKey}:${run.startedAt}`);
  _vigiliaDebugIndicatorRuns.set(sessionKey, indicatorRunId);
  // El ciclo CDP dejó de pasar por AuroraPageAgent.actuar(), que era quien
  // pintaba el borde violeta histórico. Mostrarlo aquí conserva la señal
  // visual sin usar observers ni scripting DOM: el transporte lo inyecta por
  // Runtime.evaluate en el target exacto de esta sesión.
  await _vigiliaShowDebugIndicator(owner, `Aurora: ${lista ? `${lista.tools.length} tools` : String(msg.tool || 'tool')}`);

  // Primer await tras claim: desde este punto el request ya es durable antes
  // de tocar el backend. La service worker no puede suspenderse a mitad del
  // tramo síncrono claim -> registro -> persistencia.
  if (run.durableRecord) await _auroraPersistSupervisorState();
  const VIGILIA_EXECUTION_TIMEOUT_MS = 16 * 60 * 1000;
  const executionTimeout = AbortSignal.timeout(VIGILIA_EXECUTION_TIMEOUT_MS);
  const executionSignal = AbortSignal.any([controller.signal, executionTimeout]);
  const onExecutionTimeout = () => {
    if (!executionTimeout.aborted || controller.signal.aborted) return;
    try { controller.abort(new DOMException('vigilia_execution_timeout', 'TimeoutError')); } catch (_) {}
    _vigiliaCancelBackend(run.requestIds).catch(() => {});
  };
  executionTimeout.addEventListener('abort', onExecutionTimeout, { once: true });

  _emitVigiliaProgress(msg, sender, 'captured');
  try {
    await _ensureToken();
    owner.browserInstanceId = await getBrowserInstanceId();
    if (run.durableRecord) {
      run.durableRecord.owner = { ...owner };
      run.durableRecord.serverRuntimeId = String(_auroraServerRuntimeId || '');
      run.durableRecord.phase = 'backend_started';
      await _auroraPersistSupervisorState();
    }
    _emitVigiliaProgress(msg, sender, 'executing');
    let result;
    if (lista) {
      result = await _vigiliaExecuteTools(lista, {
        parentId: String(msg.id || ''), owner, controller,
        toolFormat: msg.toolFormat || null,
        onChildState: (child, state, childResult) =>
          _vigiliaUpdateToolState(run, child, state, childResult),
      });
    } else {
      try {
        const response = await _vigiliaEjecutarConReintento401('/vigilia/ejecutar', {
          requestId: msg.id, tool: msg.tool, args: msg.args || {}, owner,
          toolFormat: msg.toolFormat || null,
        }, { signal: controller.signal }).finally(_vigiliaWatchApprovals(msg, sender));
        if (!response.ok) {
          result = {
            ok: false, kind: 'http', error: `Aurora respondió ${response.status}`,
            feedback: `[tool:${msg.tool} ERROR · http ${response.status}]\n`
              + 'Aurora rejected the request, so the tool did NOT run. You can request it again.',
          };
        } else {
          result = await response.json();
        }
      } catch (error) {
        if (controller.signal.aborted) throw error;
        const detail = error?.message || String(error);
        result = {
          ok: false, kind: 'red', error: detail,
          feedback: `[tool:${msg.tool} ERROR · red]\n${detail}\n`
            + 'Aurora no pudo alcanzar el backend local en localhost/127.0.0.1:7779. La tool NO se ejecutó.',
        };
      }
    }

    if (msg.repairNotice && result?.feedback) {
      result = { ...result, feedback: String(msg.repairNotice) + String(result.feedback) };
    }
    if (Number.isFinite(msg.captureMs) && result?.feedback) {
      result = { ...result, feedback: _vigiliaWithCaptureTime(String(result.feedback), msg.captureMs) };
    }
    if (!_auroraRunAlive(run)) return { ok: false, kind: 'cancelled', error: 'aurora_session_stopped' };
    if (run.durableRecord) {
      run.durableRecord.phase = 'result_ready';
      run.durableRecord.result = result && typeof result === 'object' ? { ...result } : result;
      await _auroraPersistSupervisorState();
    }
    const finalPhase = result?.kind === 'tool_error' || result?.ok === false ? 'error' : 'completed';
    const finalDetail = {
      update: String(result?.error || result?.output || result?.feedback || '').slice(0, 1800),
    };
    _emitVigiliaProgress(msg, sender, finalPhase, finalDetail);
    _vigiliaRecordRecentHistory(run, finalPhase, finalDetail);

    // Tool suelta: result.isImage/result.image (una sola). Varias: cada una
    // que devolvió imagen queda juntado en result.images por
    // _vigiliaAggregateTools -- sin esto un mensaje con un screenshot
    // adentro nunca disparaba el adjunto.
    const imagenesVarias = Array.isArray(result?.images) ? result.images.filter(Boolean) : [];
    const llevaImagenUnica = Boolean(result?.isImage && result?.image);
    const llevaImagen = llevaImagenUnica || imagenesVarias.length > 0;
    let attachment = null;
    if (!_auroraRunAlive(run)) return { ok: false, kind: 'cancelled', error: 'aurora_session_stopped' };
    if (deliverCdp && deliverImagesCdp && llevaImagen) {
      const images = llevaImagenUnica ? [result.image] : imagenesVarias;
      attachment = await _auroraRaceRunAbort(run, globalThis.AuroraCdpDeliver.deliver({
        ..._vigiliaCdpTarget(owner),
        op: 'attach',
        payload: { images },
      })).catch(error => ({ ok: false, error: error?.message || String(error) }));
      if (attachment?.aborted || !_auroraRunAlive(run)) {
        return { ok: false, kind: 'cancelled', error: 'aurora_session_stopped' };
      }
    }
    if (deliverCdp && result?.feedback && (!llevaImagen || (deliverImagesCdp && attachment?.ok))) {
      const delivery = await _vigiliaDeliverCdp(result, msg, sender, owner, run).catch(error => ({
        ok: false, error: error?.message || String(error),
      }));
      result = {
        ...result,
        deliveredByCdp: delivery?.ok === true,
        cdpDelivery: delivery,
        imageDelivery: attachment,
      };
      if (delivery?.ok) {
        _emitVigiliaProgress(msg, sender, 'delivered', { update: delivery.via || 'cdp' });
      } else {
        // La entrega por CDP falló (p. ej. el adapter rechazó insertText porque
        // el __pmView quedó stale). Sin este else el HUD se quedaba congelado
        // en 'delivering' para siempre — mentía "Enviando resultado" mientras
        // la tool ya había terminado. Se emite un estado final visible.
        const motivo = String(delivery?.error || 'No se pudo entregar el resultado al proveedor');
        const phase = /adjunto|attachment/i.test(motivo) ? 'blocked' : 'error';
        _emitVigiliaProgress(msg, sender, phase, { update: motivo });
      }
    }
    return result;
  } catch (error) {
    const cancelled = controller.signal.aborted;
    const finalPhase = cancelled ? 'cancelled' : 'error';
    const finalDetail = { update: error?.message || String(error) };
    _emitVigiliaProgress(msg, sender, finalPhase, finalDetail);
    _vigiliaRecordRecentHistory(run, finalPhase, finalDetail);
    return {
      ok: false,
      kind: cancelled
        ? (controller.signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled')
        : 'red',
      error: error?.message || String(error),
    };
  } finally {
    try { executionTimeout.removeEventListener('abort', onExecutionTimeout); } catch (_) {}
    if (_vigiliaExecutions.get(sessionKey) === run) _vigiliaExecutions.delete(sessionKey);
    // El registro durable se usa para sobrevivir una suspensión mientras la
    // tool está capturada o ejecutándose. Después de salir, result_ready ya no
    // es una ejecución activa y debe desaparecer del storage; de lo contrario
    // un nuevo service worker lo rehidrata como sesión ocupada/stale.
    if (run.durableRecord) await _auroraPersistSupervisorState();
    // No apagar el indicador de una ejecución nueva si un replay reemplazó a
    // esta run mientras la anterior todavía estaba saliendo.
    if (_vigiliaDebugIndicatorRuns.get(sessionKey) === indicatorRunId) {
      _vigiliaDebugIndicatorRuns.delete(sessionKey);
      await _vigiliaClearDebugIndicator(owner);
    }
  }
}

const _vigiliaCdpWatchers = new Map();
const AURORA_CDP_SUPERVISOR_STATE = 'aurora:cdp_supervisor_state_v1';
// Config de autocontinuar (incluye el prompt custom). Vive en la DB de Aurora
// (ajustes/autoContinue) para sobrevivir a recargas de la extensión; el mapa en
// memoria es sólo la cache de trabajo. La clave local vieja quedó deprecada.
const AURORA_AUTO_CONTINUE_LOCAL = 'aurora:auto_continue_v1';
const AURORA_AUTO_CONTINUE_SETTING = 'autoContinue';
const AURORA_AUTO_CONTINUE_DEFAULT = 'Continúa con el trabajo.';
const _auroraRecoveredWatchers = new Map();
const _auroraRecoveredCloudRuns = new Map();
const _auroraRecoveredVigiliaRuns = new Map();
const _vigiliaAutoContinue = new Map();
let _auroraSupervisorStateLoaded = false;
let _auroraSupervisorStatePromise = null;
let _auroraSupervisorPersistQueue = Promise.resolve();
let _vigiliaAutoContinueLoaded = false;
let _vigiliaAutoContinueLoadPromise = null;

function _vigiliaAutoContinueKey(owner = {}) {
  const provider = String(owner.driver || owner.provider || owner.sitio || '').trim().toLowerCase();
  const pane = String(owner.paneId || '').trim();
  let conversation = String(owner.conversacion || '').trim();
  if (!conversation) {
    try {
      const parsed = new URL(String(owner.href || ''));
      conversation = `${parsed.origin}${parsed.pathname}`;
    } catch (_) { conversation = String(owner.href || '').split(/[?#]/, 1)[0]; }
  }
  return `${provider || 'provider'}|${pane || conversation || `tab:${owner.tabId ?? 'unknown'}`}`;
}

function _vigiliaAutoContinuePrompt(value) {
  return String(value || '').trim().slice(0, 12000) || AURORA_AUTO_CONTINUE_DEFAULT;
}

function _vigiliaAbsorberAutoContinueRecords(records) {
  if (!records || typeof records !== 'object') return;
  for (const [key, value] of Object.entries(records)) {
    if (!value || typeof value !== 'object') continue;
    _vigiliaAutoContinue.set(key, {
      ...value, key,
      enabled: value.enabled === true,
      prompt: _vigiliaAutoContinuePrompt(value.prompt),
    });
  }
}

async function _vigiliaLoadAutoContinue() {
  if (_vigiliaAutoContinueLoaded) return true;
  if (_vigiliaAutoContinueLoadPromise) return _vigiliaAutoContinueLoadPromise;
  _vigiliaAutoContinueLoadPromise = (async () => {
    try {
      await _ensureToken();
      const r = await fetch(`${AURORA}/db/ajustes/${AURORA_AUTO_CONTINUE_SETTING}`, {
        headers: _hdrs(), cache: 'no-store', signal: AbortSignal.timeout(4000),
      });
      if (!r.ok) throw new Error(`auto_continue load -> ${r.status}`);
      const data = await r.json();
      _vigiliaAbsorberAutoContinueRecords(data?.valor ? JSON.parse(data.valor) : null);
      // Migración única: si la DB no tiene nada pero quedó config en la clave
      // local vieja, subirla y limpiarla.
      if (!data?.valor) {
        const legacy = await chrome.storage.local.get([AURORA_AUTO_CONTINUE_LOCAL]).catch(() => null);
        if (legacy?.[AURORA_AUTO_CONTINUE_LOCAL]) {
          _vigiliaAbsorberAutoContinueRecords(legacy[AURORA_AUTO_CONTINUE_LOCAL]);
          _vigiliaAutoContinueLoaded = true;
          void _vigiliaPersistAutoContinue();
          void chrome.storage.local.remove(AURORA_AUTO_CONTINUE_LOCAL).catch(() => {});
        }
      }
      _vigiliaAutoContinueLoaded = true;
    } catch (error) {
      // No marcar loaded: reintenta en la próxima llamada. Así un persist con el
      // mapa vacío nunca pisa la config real guardada en la DB.
      _bgMark?.('vigilia_auto_continue_load_failed', error?.message || String(error));
    }
    return _vigiliaAutoContinueLoaded;
  })().finally(() => { _vigiliaAutoContinueLoadPromise = null; });
  return _vigiliaAutoContinueLoadPromise;
}

// Persistencia con debounce: los checkpoints del ciclo pueden dispararla cada
// pocos segundos y cada PUT emite un evento WS. 800ms de coalescencia alcanzan.
let _vigiliaAutoContinuePersistTimer = null;
let _vigiliaAutoContinuePersistWaiters = [];
function _vigiliaPersistAutoContinue() {
  if (!_vigiliaAutoContinueLoaded) return Promise.resolve();
  return new Promise(resolve => {
    _vigiliaAutoContinuePersistWaiters.push(resolve);
    if (_vigiliaAutoContinuePersistTimer) return;
    _vigiliaAutoContinuePersistTimer = setTimeout(async () => {
      _vigiliaAutoContinuePersistTimer = null;
      const waiters = _vigiliaAutoContinuePersistWaiters;
      _vigiliaAutoContinuePersistWaiters = [];
      try {
        await _ensureToken();
        await fetch(`${AURORA}/db/ajustes/${AURORA_AUTO_CONTINUE_SETTING}`, {
          method: 'PUT', headers: _hdrs(),
          body: JSON.stringify({ valor: JSON.stringify(Object.fromEntries(_vigiliaAutoContinue)) }),
        });
      } catch (error) {
        _bgMark?.('vigilia_auto_continue_persist_failed', error?.message || String(error));
      }
      for (const fn of waiters) fn();
    }, 800);
  });
}

function _vigiliaAutoContinueConfig(ownerOrWatch = {}) {
  const key = String(ownerOrWatch.autoContinueKey || _vigiliaAutoContinueKey(ownerOrWatch.owner || ownerOrWatch));
  const config = _vigiliaAutoContinue.get(key);
  return config?.enabled === true ? config : null;
}

function _vigiliaAutoContinueBaseline(identity = {}, snapshot = {}) {
  return {
    captured: true,
    turnId: String(snapshot?.turnId || identity.turnId || ''),
    toolId: String(identity.toolId || ''),
    turnIds: Array.isArray(snapshot?.turnIds)
      ? snapshot.turnIds.map(value => String(value || '')).filter(Boolean).slice(-200)
      : (identity.turnId ? [String(identity.turnId)] : []),
    contentFingerprint: String(identity.contentFingerprint || ''),
  };
}

async function _vigiliaAutoContinueCheckpoint(watch, identity, snapshot, pending = undefined) {
  const config = _vigiliaAutoContinueConfig(watch);
  if (!config) return null;
  config.baseline = _vigiliaAutoContinueBaseline(identity, snapshot);
  config.owner = { ...(config.owner || {}), ...(watch.owner || {}) };
  config.updatedAt = Date.now();
  if (pending !== undefined) config.pending = pending;
  // Actividad real confirma que el watcher sigue vivo: cualquier racha de
  // fallos de reconexión que se venía arrastrando queda obsoleta.
  config.resumeFailCount = 0;
  config.notifiedStuck = false;
  _vigiliaAutoContinue.set(config.key, config);
  await _vigiliaPersistAutoContinue();
  return config;
}

const VIGILIA_AUTO_RESUME_ALARM = 'aurora:vigilia_auto_resume_v1';
// Mismo umbral que "no responde en un minuto": si >> está activo, no hay
// watcher vivo para esa conversación y ya pasó este tiempo desde el último
// checkpoint real, algo se cayó (ej. un reload de la extensión) y nadie lo
// va a reintentar solo — sólo un submit nuevo del usuario lo revive hoy.
const VIGILIA_AUTO_RESUME_IDLE_MS = 60000;

// Barrido periódico: revive watchers de >> que murieron sin que el usuario
// mandara un mensaje nuevo (típicamente un reload de la extensión a mitad de
// conversación). Usa el baseline ya guardado en el checkpoint para no releer
// el turno que ya se procesó — retoma justo donde se cayó, no desde cero. Si
// no logra reconectar tras un par de intentos, avisa al LLM en vez de dejarlo
// esperando una respuesta que nunca va a llegar.
async function _vigiliaSweepAutoContinueOrphans() {
  await _vigiliaLoadAutoContinue();
  const now = Date.now();
  let touched = false;
  for (const [key, config] of [..._vigiliaAutoContinue.entries()]) {
    if (config?.enabled !== true) continue;
    const owner = config.owner || {};
    if (_auroraSessionStopped(owner)) continue;
    if (_vigiliaWatchParaOwner(owner)) continue;
    if (now - Number(config.updatedAt || 0) < VIGILIA_AUTO_RESUME_IDLE_MS) continue;
    if (!config.baseline) continue;
    const target = _vigiliaCdpTarget(owner);
    if (!target.tabId && !target.targetUrl) continue;

    const resumed = await _vigiliaStartCdpWatch({
      type: 'VIGILIA_CDP_WATCH', activation: 'generation_start', persistent: true,
      ciclo: 'auto_continue_resume', iniciadoEn: now, baselineCaptured: true,
      baselineTurnId: String(config.baseline.turnId || ''),
      baselineTurnIds: Array.isArray(config.baseline.turnIds) ? config.baseline.turnIds : [],
      baselineToolId: String(config.baseline.toolId || ''),
      baselineFingerprint: String(config.baseline.contentFingerprint || ''),
      origen: { ...owner },
    }, { tab: { id: owner.tabId, windowId: owner.windowId }, frameId: owner.frameId || 0 })
      .catch(error => ({ ok: false, owned: false, error: error?.message || String(error) }));

    if (resumed?.owned) {
      config.resumeFailCount = 0;
      _vigiliaAutoContinue.set(key, config);
      touched = true;
      globalThis.__auroraDebugLog?.('vigilia_auto_continue_resumed', { key, tabId: owner.tabId });
      continue;
    }

    config.resumeFailCount = Number(config.resumeFailCount || 0) + 1;
    _vigiliaAutoContinue.set(key, config);
    touched = true;
    globalThis.__auroraDebugLog?.('vigilia_auto_continue_resume_failed', {
      key, attempt: config.resumeFailCount, error: resumed?.error || 'unknown',
    });
    // Dos intentos fallidos (~1 min de barrido) antes de avisar: un solo fallo
    // puede ser una carrera transitoria contra el propio reload, no vale la
    // pena molestar al LLM por eso.
    if (config.resumeFailCount === 2 && !config.notifiedStuck) {
      const feedback = 'Aurora perdió el hilo de esta conversación (el watcher que la seguía se cayó) '
        + 'y no pudo reconectar automáticamente. Si esperabas que se ejecutara una tool que ya pediste, '
        + 'no se va a ejecutar sola — probá pedirla de nuevo o usar otra tool.';
      const delivery = await globalThis.AuroraCdpDeliver?.deliverFeedback?.({
        ...target, text: feedback, requestId: `auto-resume-stuck-${key}`, internal: false,
      }).catch(error => ({ ok: false, error: error?.message || String(error) }));
      config.notifiedStuck = delivery?.ok === true;
      _vigiliaAutoContinue.set(key, config);
    }
  }
  if (touched) await _vigiliaPersistAutoContinue().catch(() => {});
}

chrome.alarms?.create?.(VIGILIA_AUTO_RESUME_ALARM, { periodInMinutes: 0.5 });
chrome.alarms?.onAlarm?.addListener?.(alarm => {
  if (alarm.name !== VIGILIA_AUTO_RESUME_ALARM) return;
  void _vigiliaSweepAutoContinueOrphans().catch(() => {});
});

async function _vigiliaFlushAutoContinuePending(watch) {
  const config = _vigiliaAutoContinueConfig(watch);
  const pending = config?.pending;
  if (!pending?.requestId || !pending?.prompt) return { ok: true, skipped: true };
  // Único punto donde >> realmente escribe en la página. El chequeo de
  // "sigue vivo" al tope del loop puede quedar varios await atrás para
  // cuando se llega acá — un stop manual en ese hueco no debe pisarse.
  // No cancela una entrega ya en vuelo (deliverFeedback no soporta abort a
  // mitad de un submit ya despachado, igual que cualquier otra entrega de
  // tool), pero cierra la ventana real: nunca arranca a escribir si el
  // turno ya fue detenido.
  if (!_auroraRunAlive(watch)) {
    return { ok: false, skipped: true, reason: 'session_stopped' };
  }
  // Retardo de AUTOCONTINUAR: control propio, separado del de tools. Sólo llega
  // acá el camino sin tool (turno normal → se inyecta "continúa"); si hubo tool,
  // la maneja el ciclo de tools y su propio retardo de procesación.
  const retardo = _resolveMessageDelay('autoContinue', watch.owner || config.owner);
  if (retardo > 0) {
    await _vigiliaPause(retardo);
    if (!_auroraRunAlive(watch)) return { ok: false, skipped: true, reason: 'session_stopped' };
  }
  // El usuario pudo apagar >> mientras esperábamos el retardo. No usar la
  // referencia config capturada antes del await: puede estar deshabilitada.
  const latest = _vigiliaAutoContinueConfig(watch);
  if (!latest || latest.pending?.requestId !== pending.requestId || !_auroraRunAlive(watch)) {
    return { ok: false, skipped: true, reason: 'auto_continue_disabled' };
  }
  const delivery = await globalThis.AuroraCdpDeliver.deliverFeedback({ 
    ..._vigiliaCdpTarget(watch.owner || config.owner || {}),
    text: String(pending.prompt), requestId: String(pending.requestId), internal: false,
  }).catch(error => ({ ok: false, error: error?.message || String(error) }));
  if (delivery?.ok) {
    config.pending = null;
    config.updatedAt = Date.now();
    _vigiliaAutoContinue.set(config.key, config);
    await _vigiliaPersistAutoContinue();
  }
  return delivery;
}

function _auroraSerializableWatch(watch = {}) {
  if (!watch?.persistent || !watch?.owner) return null;
  return {
    key: String(watch.key || ''), owner: { ...(watch.owner || {}) },
    ciclo: String(watch.ciclo || ''), endpointId: String(watch.endpointId || ''),
    persistent: true,
    cycleScoped: watch.cycleScoped === true,
    recovered: watch.recovered === true,
    startedAt: Number(watch.startedAt || Date.now()),
    lastSeenAt: Number(watch.lastSeenAt || Date.now()),
    baseline: {
      captured: watch.baseline?.captured === true,
      turnId: String(watch.baseline?.turnId || ''),
      toolId: String(watch.baseline?.toolId || ''),
      turnIds: Array.isArray(watch.baseline?.turnIds) ? watch.baseline.turnIds.map(String) : [],
      contentFingerprint: String(watch.baseline?.contentFingerprint || ''),
    },
  };
}

function _auroraSupervisorSnapshot() {
  const watchers = new Map(_auroraRecoveredWatchers);
  for (const watch of _vigiliaCdpWatchers.values()) {
    const serial = _auroraSerializableWatch(watch);
    if (serial) watchers.set(serial.key || _auroraSessionKey(serial.owner), serial);
  }
  const executions = Object.fromEntries(_auroraRecoveredVigiliaRuns);
  for (const run of _vigiliaExecutions.values()) {
    if (!run?.durableRecord?.requestId) continue;
    executions[run.durableRecord.requestId] = {
      ...run.durableRecord,
      owner: { ...(run.durableRecord.owner || run.owner || {}) },
      msg: run.durableRecord.msg ? { ...run.durableRecord.msg } : null,
      result: run.durableRecord.result ? { ...run.durableRecord.result } : null,
    };
  }
  const cloudCutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [requestId, saved] of [..._auroraRecoveredCloudRuns.entries()]) {
    if (saved?.completed === true && Number(saved.completedAt || 0) < cloudCutoff) {
      _auroraRecoveredCloudRuns.delete(requestId);
    }
  }
  const clouds = Object.fromEntries(_auroraRecoveredCloudRuns);
  for (const [requestId, run] of _cloudAskRuns.entries()) {
    if (!run?.resumeState?.submitted || run?.acknowledged === true) continue;
    // Un completion durable tiene prioridad sobre el run vivo hasta que la UI
    // haga ACK; de otro modo este loop lo degradaría otra vez a "submitted".
    if (clouds[requestId]?.completed === true) continue;
    clouds[requestId] = {
      requestId, owner: { ...(run.owner || {}) }, epoch: Number(run.epoch || 0),
      startedAt: Number(run.startedAt || Date.now()),
      urlFragment: String(run.urlFragment || ''), targetUrl: String(run.targetUrl || ''),
      paneId: String(run.paneId || ''), tabId: Number.isInteger(run.tabId) ? run.tabId : null,
      timeoutMs: Number(run.timeoutMs || 180000), arranqueMs: Number(run.arranqueMs || 45000),
      resumeState: { ...(run.resumeState || {}) },
    };
  }
  return {
    version: 1, savedAt: Date.now(),
    epochs: Object.fromEntries(_auroraSessionEpochs),
    stopped: Object.fromEntries(_auroraStoppedSessions),
    watchers: [...watchers.values()], clouds, executions,
  };
}

function _auroraPersistSupervisorState() {
  _auroraSupervisorPersistQueue = _auroraSupervisorPersistQueue.then(
    () => chrome.storage.session.set({ [AURORA_CDP_SUPERVISOR_STATE]: _auroraSupervisorSnapshot() }),
    () => chrome.storage.session.set({ [AURORA_CDP_SUPERVISOR_STATE]: _auroraSupervisorSnapshot() }),
  );
  return _auroraSupervisorPersistQueue;
}

async function _auroraRestoreSupervisorState() {
  if (_auroraSupervisorStateLoaded) return true;
  if (_auroraSupervisorStatePromise) return _auroraSupervisorStatePromise;
  _auroraSupervisorStatePromise = (async () => {
    const stored = await chrome.storage.session.get([AURORA_CDP_SUPERVISOR_STATE]);
    const state = stored?.[AURORA_CDP_SUPERVISOR_STATE];
    if (state && typeof state === 'object') {
      for (const [key, value] of Object.entries(state.epochs || {})) {
        const epoch = Number(value || 0);
        if (epoch > 0) _auroraSessionEpochs.set(key, epoch);
      }
      for (const [key, value] of Object.entries(state.stopped || {})) {
        if (value && typeof value === 'object') _auroraStoppedSessions.set(key, value);
      }
      // Watchers CDP are intentionally not restored. A worker restart is not
      // evidence of a new provider generation, so reattaching here would violate
      // trigger-only mode and can execute/observe historical output while idle.
      const hadSavedWatchers = Array.isArray(state.watchers) && state.watchers.length > 0;
      for (const [requestId, run] of Object.entries(state.clouds || {})) {
        if (run?.completed === true) {
          // Un resultado terminado puede ser leído por la UI hasta su ACK, pero
          // nunca se reanuda ni se entrega otra vez al proveedor.
          _auroraRecoveredCloudRuns.set(requestId, { ...run, requestId });
          continue;
        }
        // Los runs submitted/feedback_ready son material de una ejecución
        // anterior. No se rehidratan: restaurarlos puede volver a enviar el
        // prompt o el feedback de una tool sin una generación nueva.
        if (run?.resumeState?.submitted === true) {
          _bgMark('cloud_recovery_blocked_after_reload', {
            requestId, status: run.resumeState?.status || run.status || null,
          });
        }
      }
            let droppedExecution = false;
      for (const [requestId, run] of Object.entries(state.executions || {})) {
        if (!run?.msg || !run?.owner) { droppedExecution = true; continue; }
        const phase = String(run.phase || '');
        const age = Date.now() - Number(run.startedAt || 0);
        // Sólo estas fases tienen trabajo reanudable. `result_ready`, error y
        // completed son restos de una ejecución ya terminada; restaurarlos
        // convierte una conversación sana en `session_busy` permanente.
        if (!['captured', 'backend_started'].includes(phase)
            || !Number.isFinite(age) || age > 16 * 60 * 1000) {
          droppedExecution = true;
          continue;
        }
        _auroraRecoveredVigiliaRuns.set(requestId, { ...run, requestId });
      }
      if (droppedExecution || hadSavedWatchers) await _auroraPersistSupervisorState();

    }
    _auroraSupervisorStateLoaded = true;
    return true;
  })().finally(() => { _auroraSupervisorStatePromise = null; });
  return _auroraSupervisorStatePromise;
}

const _vigiliaCdpGuard = AuroraVigiliaCdpGuard.create({ storage: chrome.storage.session });
const _VIGILIA_CDP_PROVIDERS = new Set(['chatgpt', 'gemini', 'claude', 'claude-code', 'deepseek', 'kimi', 'meta']);

function _vigiliaMismoTarget(a = {}, b = {}) {
  const paneA = String(a.paneId || a.channelId || '');
  const paneB = String(b.paneId || b.channelId || '');
  if (paneA || paneB) return Boolean(paneA && paneB && paneA === paneB);
  if (Number.isInteger(a.tabId) && Number.isInteger(b.tabId)) {
    return a.tabId === b.tabId && Number(a.frameId || 0) === Number(b.frameId || 0);
  }
  // A recovered watcher may have no tabId. Match its canonical conversation
  // instead of launching a second watcher for the same top-level document.
  if (a.surface === 'tab' && b.surface === 'tab') {
    try {
      const x = new URL(String(a.href || ''));
      const y = new URL(String(b.href || ''));
      return x.origin === y.origin && x.pathname === y.pathname
        && Number(a.frameId || 0) === Number(b.frameId || 0);
    } catch (_) {}
  }
  return false;
}

function _vigiliaWatchParaOwner(owner = {}) {
  for (const watch of _vigiliaCdpWatchers.values()) {
    if (!watch?.controller?.signal?.aborted && _vigiliaMismoTarget(watch.owner, owner)) return watch;
  }
  return null;
}

function _vigiliaTextFingerprint(text) {
  let hash = 5381;
  const value = String(text || '');
  for (let i = 0; i < value.length; i += 1) {
    hash = ((hash * 33) ^ value.charCodeAt(i)) >>> 0;
  }
  return `${hash.toString(36)}-${value.length.toString(36)}`;
}

const _vigiliaPause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Session memory is written from the CDP snapshot, not from provider DOM
// observers. The iframe URL is the durable identity that Aurora must restore
// after the extension/service worker reloads.
const _vigiliaSessionUrlWrites = new Map();
const _VIGILIA_SESSION_AUTH_RE = /\/(auth|login|signin|sign-in|logout|signup|onboarding)([/?#]|$)/i;

async function _vigiliaPersistCdpSessionUrl(owner = {}, snapshot = {}) {
  const rawUrl = String(snapshot?.href || '').trim();
  if (!/^https?:\/\//i.test(rawUrl)) return false;
  let parsed;
  try { parsed = new URL(rawUrl); } catch (_) { return false; }
  parsed.hash = '';
  const path = parsed.pathname || '/';
  const segments = path.split('/').filter(Boolean);
  if (_VIGILIA_SESSION_AUTH_RE.test(path) || segments.length < 2) return false;
  // Un id de conversación real nunca lleva ":" (p.ej. "/c/WEB:<uuid>" es basura
  // de una URL que Aurora fabricó a partir de un id interno). Persistirla crea
  // un lazo: se restaura, el proveedor redirige a la home y la sesión se pierde.
  if (segments.some(seg => seg.includes(':'))) return false;
  const surfaceRaw = String(owner.surface || snapshot?.context?.surface || '').trim();
  const surface = surfaceRaw && surfaceRaw !== 'embedded-unknown'
    ? surfaceRaw : (owner.paneId ? 'assistant-cloud' : 'llmcloud');
  const paneId = String(owner.paneId || snapshot?.context?.paneId || '').trim();
  const aiId = paneId ? `${surface}:${paneId}:${parsed.host}` : `${surface}:${parsed.host}`;
  const url = parsed.toString();
  if (_vigiliaSessionUrlWrites.get(aiId) === url) return false;
  try {
    await _ensureToken();
    const response = await fetch(`${AURORA}/db/llm/history`, {
      method: 'PUT', headers: _hdrs(),
      body: JSON.stringify({ slot: 'sniffer', ai_id: aiId, url }),
    });
    if (!response.ok) throw new Error(`session history -> ${response.status}`);
    _vigiliaSessionUrlWrites.set(aiId, url);
    _bgMark('vigilia_cdp_session_url_saved', { aiId, url });
    return true;
  } catch (error) {
    _bgMark('vigilia_cdp_session_url_save_failed', { aiId, error: error?.message || String(error) });
    return false;
  }
}

async function _vigiliaCdpSnapshot(owner) {
  const target = _vigiliaCdpTarget(owner);
  const snapshot = await globalThis.AuroraCdpDeliver.deliver({
    ...target,
    op: 'tool_snapshot',
  });
  // El watcher sólo puede considerar el último turno observado. Nunca se
  // consulta search_tool_last aquí: esa operación recorre el historial y puede
  // rescatar una tool vieja después de que el service worker se recarga.
  // search_tool_last queda reservado para una acción explícita de reprocesado,
  // no para la vigilancia automática.
  return snapshot;
}

/** Adds "· capture N" (how long the tool took to be captured after Stop) to the first result header. */
function _vigiliaWithCaptureTime(feedback, ms) {
  const label = ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
  return feedback.replace(/\[(tool:[^\]\n]*|tools ·[^\]\n]*)\]/, (_, head) => `[${head} · capture ${label}]`);
}

async function _vigiliaCdpGenerationState(owner) {
  const target = _vigiliaCdpTarget(owner);
  return globalThis.AuroraCdpDeliver.deliver({
    ...target,
    op: 'generation_state',
  });
}

function _vigiliaJsonRepairFeedback(hallazgo = {}, contexto = {}) {
  const repair = hallazgo?.reparacion;
  const envelope = repair?.envelope;
  if (!hallazgo?.repairable || !envelope || envelope.tool !== 'aurora_tool_fix_json') {

    return `[tool-request ERROR · ${hallazgo?.code || 'tool_json_invalid'}]\n${hallazgo?.error || 'invalid tool JSON'}\n\n`

            + `[Aurora tool fix json · code=${hallazgo?.code || 'tool_json_invalid'}] `
      + 'Do not repeat the malformed JSON. Re-emit the SAME complete call inside this envelope, '
      + 'using args.call as a structured object (not a JSON string). For an open string or a '
      + 'mutating tool, Aurora cannot invent missing text; restore the complete original value. '
      + 'Do not change the tool or its arguments. Emit this as the last JSON '

      + 'block of the VISIBLE message.\n\n'
      + '```json\n{"tool":"aurora_tool_fix_json","args":{"call":{"tool":"<ORIGINAL_TOOL>","args":{}}}}\n```';
  }
  const json = JSON.stringify(envelope);
    return `[tool-request ERROR · ${hallazgo.code || 'tool_json_incomplete'}]\n${hallazgo.error}\n\n`

    + '[Aurora tool fix json]\n'
    + 'Aurora found a complete structural repair candidate. Do not invent or alter the payload. '
    + 'Emit this exact recovery envelope as the last JSON block; Aurora will validate the nested '
    + 'JSON again and then execute the original tool once on this same pane.\n\n'
    + '```json\n' + json + '\n```';
}

function _vigiliaJsonRepairedNotice(hallazgo = {}) {
  const avisoPensamientoFalso = hallazgo?.fakeThinkingRescued
    ? '[🟠 Aurora extension message: WARNING] ChatGPT placed the actual response or tool request inside transient thinking instead of the visible assistant message. '
      + 'Aurora rescued, validated, and processed it so the work was not lost. '
      + 'Next time, write the tool request in the VISIBLE assistant message and put the complete request inside a fenced ```json block.\n\n'
    : '';
  if (!hallazgo?.reparado) return avisoPensamientoFalso;
  if (hallazgo.repairKind === 'bare_json') {
    return avisoPensamientoFalso + '[🟠 Aurora extension message: WARNING] Your tool request was bare JSON, not inside a fenced ```json block. '
      + 'Aurora rescued and ran it only after strict JSON and tool-contract validation. '
      + 'Next time, emit the complete request inside a fenced ```json block.\n\n';
  }
  if (hallazgo.repairKind === 'unlabeled_fence') {
    return avisoPensamientoFalso + '[🟠 Aurora extension message: WARNING] Your tool request was inside an unlabeled code block, '
      + 'not a ```json block. Aurora rescued and ran it only after strict JSON and tool-contract validation. '
      + 'Next time, emit the complete request inside a fenced ```json block.\n\n';
  }
  if (hallazgo.repairKind === 'string_closer') {
    return avisoPensamientoFalso + '[tool-request FIXED] A string value was truncated mid-stream. Aurora closed the open string '
      + `and inserted the missing delimiter(s) "${hallazgo.reparado}". The repaired request passed strict JSON and tool-contract `
      + 'validation and ran with the original payload unchanged. Emit complete strings inside fenced ```json blocks next time.\n\n';
  }
  return avisoPensamientoFalso + '[tool-request FIXED] Your JSON structure was incomplete. Aurora inserted only the missing '
    + `closing delimiter(s) "${hallazgo.reparado}" after confirming that every string/value was complete `
    + 'and the repaired request passed strict JSON and tool-contract validation. The tool ran with the '
    + 'original payload unchanged. Emit complete JSON next time.\n\n';
}

function _vigiliaUnwrapFixJson(hallazgo = {}) {
  if (String(hallazgo?.tool || '') !== 'aurora_tool_fix_json') return hallazgo;
  const fixArgs = hallazgo?.args && typeof hallazgo.args === 'object' && !Array.isArray(hallazgo.args)
    ? hallazgo.args : {};
  const fixExtra = Object.keys(fixArgs).filter(key => !['call', 'json'].includes(key));
  if (fixExtra.length) {
    return { ...hallazgo, ok: false, code: 'tool_fix_invalid', error: `aurora_tool_fix_json args no permitidos: ${fixExtra.join(', ')}` };
  }
  const structured = fixArgs.call && typeof fixArgs.call === 'object'
    && !Array.isArray(fixArgs.call) ? fixArgs.call : null;
  const raw = fixArgs.json;
  if (structured && typeof raw === 'string' && raw.trim()) {
    return { ...hallazgo, ok: false, code: 'tool_fix_invalid', error: 'aurora_tool_fix_json debe usar args.call o args.json, no ambos' };
  }
  if (!structured && (typeof raw !== 'string' || !raw.trim())) {

        return { ...hallazgo, ok: false, code: 'tool_fix_invalid', error: 'aurora_tool_fix_json requiere args.call o args.json' };

  }
  let nested;
  try { nested = structured || JSON.parse(raw); }
  catch (error) {
        return { ...hallazgo, ok: false, code: 'tool_fix_invalid', error: `aurora_tool_fix_json payload inválido: ${error.message}` };

  }
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)
      || String(nested.tool || '') === 'aurora_tool_fix_json') {
    return { ...hallazgo, ok: false, code: 'tool_fix_invalid', error: 'aurora_tool_fix_json payload no es una tool ejecutable' };
  }
  if (Object.prototype.hasOwnProperty.call(nested, 'arguments')) {
    if (Object.prototype.hasOwnProperty.call(nested, 'args')) {
      return { ...hallazgo, ok: false, code: 'tool_fix_invalid', error: 'el payload contiene args y arguments; conserva solo args' };
    }
    const { arguments: args, ...rest } = nested;
    nested = { ...rest, args };
  }

  if (typeof nested.tool !== 'string' || !nested.tool.trim()
      || !nested.args || typeof nested.args !== 'object' || Array.isArray(nested.args)) {
        return { ...hallazgo, ok: false, code: 'tool_fix_invalid', error: 'aurora_tool_fix_json payload no cumple el contrato tool/args' };

  }
  return { ...hallazgo, ...nested, bruto: structured || raw, fixJson: true, reparado: 'aurora_tool_fix_json' };
}

async function _vigiliaMonitorCdp(watch) {
  const { key, owner, sender, ciclo, controller } = watch;
  const processed = new Set();
  let lastSignature = '';
  let stableReads = 0;
  let lastHealthAt = 0;
  // El evento START también puede venir del auto-retry de DeepSeek cuando el
  // proveedor muestra "Server is busy". En ese instante el último turno del
  // DOM sigue siendo la tool anterior: el baseline, no START por sí solo,
  // decide si apareció material nuevo.
  let waitingAfterDelivery = false;
  let generationSeen = false;
  let generatingTrueReads = 0;
  // El primer estado pertenece al baseline del watcher, no a un ciclo nuevo.
  let lastGenerating = null;
  let waitStartedAt = Date.now();
  // Stop puede desaparecer antes de que el proveedor termine de materializar
  // el último bloque Markdown. Dar una ventana breve de estabilización evita
  // cerrar el watcher justo antes de que aparezca una tool visible.
  let generationEndedAt = 0;
  let lastSeen = null;
  const FINALIZE_MIN_MS = 650;
  const FINALIZE_MAX_MS = 4500;
  // Un turno nuevo que el proveedor aún reporta incompleto (Claude Code rellena
  // el data-code-text de un bloque varios segundos después de quitar Stop) no
  // es "una respuesta sin tool": se espera a que se asiente, con este tope.
  const INCOMPLETE_MAX_MS = 90_000;
  const deadline = watch.persistent ? Infinity : Date.now() + 20 * 60 * 1000;

  // Las lecturas del poll (tool_snapshot/generation_state) no despiertan al
  // frame por costo — pero sin ESTO, ningún poll lo hace: un tab en segundo
  // plano se congela y el watcher lee DOM viejo para siempre (nunca detecta
  // que la generación terminó). El override de Emulation/lifecycle queda
  // pegado a la sesión del debugger, que se mantiene atada mientras el loop
  // siga pidiendo comandos (renovarLease se renueva en cada poll) — un solo
  // despertar acá alcanza para toda la duración del watch, no hace falta
  // repetirlo por iteración.
  await globalThis.AuroraCdpDeliver.deliver({ ..._vigiliaCdpTarget(owner), op: 'despertar' }).catch(() => {});

  try {
    while (!controller.signal.aborted && Date.now() < deadline) {
      // Mientras hay streaming sólo consultar Stop/generating. El snapshot
      // completo fuerza lectura de texto/layout y se reserva para el final.
      const state = await _vigiliaCdpGenerationState(owner).catch(error => ({
        ok: false, error: error?.message || String(error),
      }));
      if (!state?.ok) {
        await _vigiliaPause(650);
        continue;
      }
      void _vigiliaPersistCdpSessionUrl(owner, state);
      if (!_auroraRunAlive(watch)) break;

      const generating = state.generating === true;
      if (watch.autoContinueOwned && !_vigiliaAutoContinueConfig(watch)
          && !generating && !generationSeen && !waitingAfterDelivery) break;
      // Un envío durable de >> puede haber quedado entre storage y Submit
      // durante una recarga. Reusar su requestId antes de leer el siguiente
      // turno hace la entrega idempotente y nunca recorre mensajes anteriores.
      const autoPending = _vigiliaAutoContinueConfig(watch)?.pending;
      if (!generating && autoPending?.requestId) {
        const flushed = await _vigiliaFlushAutoContinuePending(watch);
        await _vigiliaPause(flushed?.ok ? 220 : 900);
        continue;
      }
      if (lastGenerating === null) {
        lastGenerating = generating;
        if (generating) {
          generatingTrueReads = 1;
          waitingAfterDelivery = false;
          stableReads = 0;
          lastSignature = '';
          await _vigiliaPause(180);
          continue;
        }
      }
      if (generating) {
        generatingTrueReads = lastGenerating === true ? generatingTrueReads + 1 : 1;
        if (generatingTrueReads >= 2) generationSeen = true;
        lastGenerating = true;
        generationEndedAt = 0;
        waitingAfterDelivery = false;
        stableReads = 0;
        lastSignature = '';
        // Captura durante el stream: algunos proveedores (ChatGPT en modo
        // razonamiento) muestran la tool unos instantes y la colapsan/desmontan
        // al terminar — para cuando el snapshot final la lee, ya no está. Cada
        // ~2s se toma un snapshot y, si trae una tool válida, se guarda por
        // turno. No se ejecuta acá; sólo sirve de respaldo si el final viene
        // vacío. También calienta el cache de razonamiento del relay.
        if (generationSeen && Date.now() - (watch._streamCapAt || 0) >= 2000) {
          watch._streamCapAt = Date.now();
          _vigiliaCdpSnapshot(owner).then(snap => {
            if (snap?.ok && snap.hallazgo?.ok && snap.turnId) {
              watch.streamTool = { hallazgo: snap.hallazgo, turnId: String(snap.turnId), at: Date.now() };
            }
          }).catch(() => {});
        }
        await _vigiliaPause(450);
        continue;
      }
      const justEnded = lastGenerating === true;
      lastGenerating = false;
      generatingTrueReads = 0;
      if (justEnded) {
        generationEndedAt = Date.now();
        stableReads = 0;
        lastSignature = '';
      }

      // Ya no hay streaming: ahora sí materializar el último turno y validar
      // la tool. Las respuestas ultrarrápidas que acabaron entre polls también
      // entran aquí y conservan el guard de turnId nuevo.
      const snapshot = await _vigiliaCdpSnapshot(owner).catch(error => ({
        ok: false, error: error?.message || String(error),
      }));
      if (!snapshot?.ok) {
        await _vigiliaPause(650);
        continue;
      }
      void _vigiliaPersistCdpSessionUrl(owner, snapshot);
      if (Number(snapshot.maximoInline) > 0) owner.maximoInline = Number(snapshot.maximoInline);

      // El health-check histórico lee document.body.innerText. No ejecutarlo
      // dentro de un ciclo trigger-only; sólo sirve para supervisores legacy
      // persistentes que permanecen ociosos buscando un pane obsoleto.
      if (!watch.cycleScoped && Date.now() - lastHealthAt >= _VIGILIA_STALE_HEALTH_INTERVAL_MS) {
        lastHealthAt = Date.now();
        const health = await globalThis.AuroraCdpDeliver.deliver({
          ..._vigiliaCdpTarget(owner), op: 'provider_health',
        }).catch(() => null);
        if (health?.ok && health.staleCandidate) {
          const recovery = await _vigiliaRecoverStaleProviderPane(owner, health);
          if (recovery?.ok) {
            waitingAfterDelivery = true;
            waitStartedAt = Date.now();
            stableReads = 0;
            lastSignature = '';
            await _vigiliaPause(900);
            continue;
          }
        }
      }

      let hallazgo = snapshot.hallazgo || { ok: false, error: null };
      // El snapshot final no encontró tool pero durante el stream sí se capturó
      // una en ESTE mismo turno (ChatGPT la colapsó/desmontó al terminar): se
      // usa la capturada. El guard de turnId evita aplicar una vieja a un turno
      // nuevo.
      if (!hallazgo.ok && !hallazgo.error && watch.streamTool?.hallazgo?.ok
          && snapshot.turnId && watch.streamTool.turnId === String(snapshot.turnId)) {
        hallazgo = watch.streamTool.hallazgo;
        globalThis.__auroraDebugLog?.('vigilia_stream_tool_fallback', {
          key, turnId: String(snapshot.turnId), tool: hallazgo.tools ? `${hallazgo.tools.length} tools` : (hallazgo.tool || null),
        });
      }
      const material = String(hallazgo.bruto || snapshot.code || snapshot.text || '');
      const currentIdentity = AuroraVigiliaCdpGuard.identity(snapshot);
      const signature = currentIdentity.signature;
      const advanced = AuroraVigiliaCdpGuard.advanced(currentIdentity, watch.baseline);
      if (signature === lastSignature) stableReads += 1;
      else { lastSignature = signature; stableReads = 1; }
      lastSeen = {
        turnId: currentIdentity.turnId || '', baselineTurnId: watch.baseline?.turnId || '',
        advanced, stableReads, complete: snapshot.complete === true,
        tool: hallazgo.ok ? (hallazgo.tools ? `${hallazgo.tools.length} tools` : hallazgo.tool) : null, error: hallazgo.error || null,
        // Diagnóstico: qué leyó del turno cuando no halló tool (quitar al cerrar el bug).
        chars: material.length, tail: material.slice(-240),
      };

      if (!advanced || stableReads < 2) {
        // Nada nuevo tras Stop: el turno no traía tool. Algo nuevo pero aún
        // cambiando: el proveedor lo está materializando; esperar a que se asiente.
        if (watch.cycleScoped && generationEndedAt
            && Date.now() - generationEndedAt >= (advanced ? INCOMPLETE_MAX_MS : FINALIZE_MAX_MS)) break;
        if ((!watch.persistent || watch.cycleScoped) && waitingAfterDelivery
            && Date.now() - waitStartedAt > 90_000) break;
        await _vigiliaPause(watch.persistent ? 700 : 350);
        continue;
      }

      if (hallazgo.ok) {
        if (!generationSeen) {
          const baselineTurnId = String(watch.baseline?.turnId || '');
          const baselineTurnIds = Array.isArray(watch.baseline?.turnIds) ? watch.baseline.turnIds : [];
          const missedGenerationWithNewTurn = Boolean(
            watch.recovered !== true
            && watch.baseline?.captured === true
            && currentIdentity.turnId
            && !baselineTurnIds.includes(currentIdentity.turnId)
            && (!baselineTurnId || currentIdentity.turnId !== baselineTurnId)
          );
          if (missedGenerationWithNewTurn) {
            // Un JSON corto puede completar entre dos polls de CDP. Si aparece
            // un turnId posterior al observado al adjuntar, el turno nuevo es
            // evidencia suficiente de una generación que el polling no vio.
            generationSeen = true;
          } else {
            // Lo que ya estaba visible al adjuntar/restaurar sí es histórico y
            // sólo se absorbe como baseline; nunca se autoejecuta.
            if (watch.persistent) {
              watch.baseline = {
                captured: true,
                turnId: currentIdentity.turnId,
                turnIds: Array.isArray(snapshot.turnIds)
                  ? snapshot.turnIds.map(value => String(value || '')).filter(Boolean)
                  : (currentIdentity.turnId ? [currentIdentity.turnId] : []),
                contentFingerprint: currentIdentity.contentFingerprint,
              };
              watch.lastSeenAt = Date.now();
              void _auroraPersistSupervisorState().catch(() => {});
            }
            waitingAfterDelivery = false;
            stableReads = 0;
            lastSignature = '';
            await _vigiliaPause(watch.persistent ? 700 : 350);
            continue;
          }
        }
        const ejecutable = _vigiliaUnwrapFixJson(hallazgo);
        if (!ejecutable.ok) {
          await _vigiliaPause(400);
          continue;
        }
        const conversation = String(owner.conversacion || snapshot.conversation || '');
        const anchor = String(snapshot.turnId || ciclo || 'cdp');
        const requestId = `vigilia-${_vigiliaTextFingerprint(`${conversation}\n${anchor}\n${ejecutable.id || ''}\n${ejecutable.bruto || ''}`)}`;
        if (processed.has(requestId) || !(await _vigiliaCdpGuard.claim(requestId))) {
          // Este snapshot ya fue consumido. Avanzar el baseline evita que el
          // watcher vuelva a tratar el mismo turno como material nuevo en cada poll.
          watch.baseline = {
            captured: true,
            turnId: currentIdentity.turnId,
            toolId: currentIdentity.toolId,
            turnIds: Array.isArray(snapshot.turnIds)
              ? snapshot.turnIds.map(value => String(value || '')).filter(Boolean)
              : (currentIdentity.turnId ? [currentIdentity.turnId] : []),
            contentFingerprint: currentIdentity.contentFingerprint,
          };
          watch.attachedIdentity = currentIdentity;
          watch.lastSeenAt = Date.now();
          if (watch.persistent) void _auroraPersistSupervisorState().catch(() => {});
          await _vigiliaAutoContinueCheckpoint(watch, currentIdentity, snapshot);
          waitingAfterDelivery = true;
          generationSeen = false;
          generatingTrueReads = 0;
          generationEndedAt = 0;
          stableReads = 0;
          lastSignature = '';
          await _vigiliaPause(450);
          continue;
        }
        processed.add(requestId);
        const request = {
          type: 'VIGILIA_EJECUTAR',
          id: requestId,
          ...(ejecutable.tools
            ? { tools: ejecutable.tools, rejected: ejecutable.rejected || [] }
            : { tool: ejecutable.tool, args: ejecutable.args || {} }),
          bruto: ejecutable.bruto || '',
          repairNotice: _vigiliaJsonRepairedNotice(ejecutable),
          origen: { ...owner, conversacion: conversation, ciclo },
        };
        // Retardo de LECTURA: Aurora ya detectó la tool pero espera antes de
        // ejecutarla — ventana para cancelar. Es el único retardo del ciclo de
        // tools; el de autocontinuar es otro (turno normal sin tool). La cuenta
        // regresiva se pinta en el borde de la tab ("Aurora: 5" … "Aurora: 1")
        // y cada tick de 1s renueva el lease CDP mientras esperamos.
        // Modo manual (-1): espera indefinidamente hasta que el usuario presione
        // Reprocesar; no ejecuta automáticamente.
        const retardoLectura = _resolveMessageDelay('tool', owner);
        if (retardoLectura === -1) {
          void _vigiliaShowCdpWatchIndicator(owner, 'Aurora: Manual').catch(() => {});
          _emitVigiliaProgress(request, sender, 'countdown', { update: 'Manual', seconds: -1 });
          try {
            await _vigiliaWaitForManualApproval(owner, controller.signal);
          } catch (_) {
            // Abortado por stop/cancelación del ciclo
            break;
          }
          if (!_auroraRunAlive(watch) || controller.signal.aborted) break;
          void _vigiliaShowCdpWatchIndicator(owner, 'Aurora: capturando').catch(() => {});
        } else if (retardoLectura > 0) {
          let cancelado = false;
          for (let n = Math.ceil(retardoLectura / 1000); n > 0; n -= 1) {
            if (!_auroraRunAlive(watch) || controller.signal.aborted) { cancelado = true; break; }
            void _vigiliaShowCdpWatchIndicator(owner, `Aurora: ${n}`).catch(() => {});
            _emitVigiliaProgress(request, sender, 'countdown', { update: String(n), seconds: n });
            await _vigiliaPause(1000);
          }
          if (cancelado || !_auroraRunAlive(watch) || controller.signal.aborted) break;
          void _vigiliaShowCdpWatchIndicator(owner, 'Aurora: capturando').catch(() => {});
        }
        // Desde que el modelo soltó Stop hasta despachar a Pi: lo que tardó en capturarse la tool.
        request.captureMs = generationEndedAt ? Date.now() - generationEndedAt : null;
        const result = await _vigiliaExecuteRequest(request, sender, { deliverCdp: true, deliverImagesCdp: true });
        // La tool ya fue consumida aunque falle la devolución del recibo.
        // Rearmar desde este snapshot impide quedar girando sobre la misma tool.
        watch.baseline = {
          captured: true,
          turnId: currentIdentity.turnId,
          toolId: currentIdentity.toolId,
          turnIds: Array.isArray(snapshot.turnIds)
            ? snapshot.turnIds.map(value => String(value || '')).filter(Boolean)
            : (currentIdentity.turnId ? [currentIdentity.turnId] : []),
          contentFingerprint: currentIdentity.contentFingerprint,
        };
        watch.attachedIdentity = currentIdentity;
        watch.lastSeenAt = Date.now();
        if (watch.persistent) void _auroraPersistSupervisorState().catch(() => {});
        await _vigiliaAutoContinueCheckpoint(watch, currentIdentity, snapshot);
        if (!result?.deliveredByCdp) {
          _bgMark('vigilia_cdp_delivery_failed', result?.cdpDelivery?.error || result?.error || 'unknown');
          // Una tool fallida no debe matar el watcher persistente: el siguiente
          // turno puede ser una nueva tool legítima y debe seguir observándose.
          // No reejecutamos automáticamente la anterior porque pudo haberse
          // ejecutado aunque su recibo CDP no regresara.
          waitingAfterDelivery = true;
          generationSeen = false;
          generatingTrueReads = 0;
          generationEndedAt = 0;
          lastGenerating = false;
          waitStartedAt = Date.now();
          stableReads = 0;
          lastSignature = '';
          await _vigiliaPause(900);
          continue;
        }
        waitingAfterDelivery = true;
        generationSeen = false;
        generatingTrueReads = 0;
        generationEndedAt = 0;
        lastGenerating = false;
        waitStartedAt = Date.now();
        stableReads = 0;
        lastSignature = '';
        await _vigiliaPause(400);
        continue;
      }

      if (hallazgo.error) {
        const invalidId = `vigilia-invalid-${_vigiliaTextFingerprint(signature)}`;
        if (!processed.has(invalidId) && await _vigiliaCdpGuard.claim(invalidId)) {
          processed.add(invalidId);
          const feedback = _vigiliaJsonRepairFeedback(hallazgo, snapshot);
          const feedbackTarget = { ..._vigiliaCdpTarget(owner), text: feedback, requestId: invalidId, internal: true };
          let delivery = await globalThis.AuroraCdpDeliver.deliverFeedback(feedbackTarget);
          if (!delivery?.ok) {
            // ChatGPT puede perder el primer insert/submit aunque el composer
            // esté disponible. Reintentar el mismo recibo es seguro: el
            // requestId y el receipt impiden duplicar un feedback confirmado.
            await _vigiliaPause(650);
            delivery = await globalThis.AuroraCdpDeliver.deliverFeedback(feedbackTarget);
          }
          if (!delivery?.ok) {

            _bgMark('vigilia_cdp_feedback_failed', delivery?.error || 'unknown');
            // El feedback fallido no autoriza a abandonar la vigilancia. El
            // provider puede recuperarse y el siguiente turno debe seguir
            // siendo detectable, aunque no reejecutemos la tool anterior.
            waitingAfterDelivery = true;
            generationSeen = false;
            generatingTrueReads = 0;
            generationEndedAt = 0;
            lastGenerating = false;
            waitStartedAt = Date.now();
            stableReads = 0;
            lastSignature = '';
            await _vigiliaPause(900);
            continue;
          }
          await _vigiliaAutoContinueCheckpoint(watch, currentIdentity, snapshot);
          waitingAfterDelivery = true;
          generationSeen = false;
          generatingTrueReads = 0;
          generationEndedAt = 0;
          lastGenerating = false;

          waitStartedAt = Date.now();
          stableReads = 0;
          lastSignature = '';
          await _vigiliaPause(400);
          continue;
        }
      } else if (watch.persistent && !watch.cycleScoped) {
        watch.baseline = {
          captured: true,
          turnId: currentIdentity.turnId,
          turnIds: Array.isArray(snapshot.turnIds)
            ? snapshot.turnIds.map(value => String(value || '')).filter(Boolean)
            : (currentIdentity.turnId ? [currentIdentity.turnId] : []),
          contentFingerprint: currentIdentity.contentFingerprint,
        };
        watch.lastSeenAt = Date.now();
        void _auroraPersistSupervisorState().catch(() => {});
        waitingAfterDelivery = false;
        stableReads = 0;
        lastSignature = '';
        await _vigiliaPause(700);
        continue;
      } else if (watch.cycleScoped) {
        // Una respuesta final sin tool sólo cierra el watcher cuando el turno
        // ya está completo y estable durante un mínimo, o al vencer el grace
        // absoluto. Así no perdemos JSON que aparece unos cientos de ms tras Stop.
        if (!generationEndedAt) generationEndedAt = Date.now();
        const finalAge = Date.now() - generationEndedAt;
        const providerComplete = snapshot.complete === true;
        // Después de entregar una tool puede nacer el siguiente turno antes
        // de que el proveedor exponga su control Stop. En ese hueco el DOM ya
        // avanzó a un placeholder, pero `generating` sigue siendo false. No
        // cerrar a los 4.5 s: la tool real puede aparecer más tarde y quedaría
        // huérfana (reproducido en ChatGPT: bash -> resultado -> read perdida).
        // Si el proveedor confirma completion, sí aplicamos el settle normal;
        // si nunca lo confirma, el límite existente de 90 s evita un watcher
        // ocioso permanente.
        if (waitingAfterDelivery && !generationSeen && !providerComplete
            && Date.now() - waitStartedAt <= 90_000) {
          await _vigiliaPause(350);
          continue;
        }
        if (finalAge < FINALIZE_MAX_MS
            && (!providerComplete || finalAge < FINALIZE_MIN_MS)) {
          await _vigiliaPause(250);
          continue;
        }
        // Con >> activo, algunos proveedores nunca exponen complete=true
        // aunque el turno ya dejó de generar y el contenido se estabilizó.
        // No retener el prompt 90 segundos: esperar 8 s para permitir que
        // aparezcan tools tardías y luego continuar el turno ya asentado.
        const auto = _vigiliaAutoContinueConfig(watch);
        const incompleteGrace = auto ? 8_000 : INCOMPLETE_MAX_MS;
        if (!providerComplete && finalAge < incompleteGrace) {
          await _vigiliaPause(350);
          continue;
        }
        if (auto) {
          // Un turno normal es el único punto donde >> interviene. Si había
          // una tool, los ramales anteriores ya la ejecutaron y entregaron su
          // resultado sin inyectar "continúa".
          const requestId = `autocontinue-${_vigiliaTextFingerprint(`${auto.key}\n${currentIdentity.signature}`)}`;
          watch.baseline = _vigiliaAutoContinueBaseline(currentIdentity, snapshot);
          watch.attachedIdentity = currentIdentity;
          watch.lastSeenAt = Date.now();
          await _vigiliaAutoContinueCheckpoint(watch, currentIdentity, snapshot, {
            requestId, prompt: _vigiliaAutoContinuePrompt(auto.prompt),
            turnId: String(currentIdentity.turnId || ''), createdAt: Date.now(),
          });
          const delivery = await _vigiliaFlushAutoContinuePending(watch);
          if (!delivery?.ok) {
            _bgMark('vigilia_auto_continue_delivery_failed', delivery?.error || 'unknown');
          }
          waitingAfterDelivery = true;
          generationSeen = false;
          generatingTrueReads = 0;
          generationEndedAt = 0;
          lastGenerating = false;
          waitStartedAt = Date.now();
          stableReads = 0;
          lastSignature = '';
          await _vigiliaPause(delivery?.ok ? 260 : 900);
          continue;
        }
        break;
      } else if (!waitingAfterDelivery) {
        break;
      }

      await _vigiliaPause(400);
    }
  } finally {
    const sigueSiendoActual = _vigiliaCdpWatchers.get(key) === watch;
    globalThis.__auroraDebugLog?.('vigilia_watch_loop_exit', {
      key, sigueSiendoActual, aborted: controller.signal.aborted,
      generationSeen, waitingAfterDelivery, lastGenerating, generatingTrueReads,
      ageMs: Date.now() - watch.startedAt, lastSeen,
    });
    if (sigueSiendoActual) {
      _vigiliaCdpWatchers.delete(key);
      // El borde de captura y el lease debugger pertenecen sólo a este ciclo.
      // Si no existe un sucesor para la misma sesión, liberar CDP ahora mismo;
      // no depender del timeout de lease para volver al estado dormido.
      await _vigiliaClearCdpWatchIndicator(owner).catch(() => {});
      const target = _vigiliaCdpTarget(owner);
      await globalThis.AuroraCdpDeliver?.soltar?.(target.urlFragment, {
        tabId: target.tabId, paneId: target.paneId,
      }).catch(() => null);
    }
  }
}

async function _vigiliaStartCdpWatch(msg, sender) {
  if (String(msg?.activation || '') !== 'generation_start') {
    return { ok: false, owned: false, ignored: true, error: 'generation_cycle_required' };
  }
  if (!globalThis.AuroraCdpDeliver?.deliver) {
    return { ok: false, owned: false, error: 'CDP transport unavailable' };
  }
  const owner = {
    windowId: sender?.tab?.windowId ?? null,
    tabId: sender?.tab?.id ?? null,
    frameId: sender?.frameId ?? 0,
    ...(msg.origen || {}),
  };
  // Vigilia uses local CDP + HTTP /vigilia/ejecutar independently of Aurora Chat WS.
  await _auroraRestoreSupervisorState().catch(() => false);
  await _vigiliaLoadAutoContinue().catch(() => false);
  if (_auroraSessionStopped(owner)) {
    return { ok: false, owned: false, stopped: true, error: 'aurora_session_stopped' };
  }
  const autoContinueKey = _vigiliaAutoContinueKey(owner);
  const autoContinue = _vigiliaAutoContinue.get(autoContinueKey)?.enabled === true;
  const existing = _vigiliaWatchParaOwner(owner);
  if (existing) {
    if (msg.persistent === true || autoContinue) existing.persistent = true;
    if (autoContinue) {
      existing.autoContinueKey = autoContinueKey;
      existing.autoContinueOwned = true;
      // Un supervisor legacy persistente no pasa por la rama cycleScoped
      // que envía el prompt de autocontinuar. Promoverlo al activar >>.
      existing.cycleScoped = true;
    }
    existing.lastSeenAt = Date.now();
    return {
      ok: true, owned: true, via: 'cdp', reused: true,
      provider: existing.owner?.driver || existing.owner?.provider || null,
      target: existing.owner?.tabId != null
        ? `tab:${existing.owner.tabId}`
        : String(existing.owner?.href || existing.owner?.paneId || ''),
    };
  }
  const target = _vigiliaCdpTarget(owner);
  if (!target.tabId && !target.targetUrl) {
    return { ok: false, owned: false, error: 'missing CDP session identity' };
  }
  const probe = await _vigiliaCdpSnapshot(owner).catch(error => ({
    ok: false, error: error?.message || String(error),
  }));
  if (!probe?.ok) return { ok: false, owned: false, error: probe?.error || 'CDP probe failed' };
  // Dos señales de la misma generación pueden entrar juntas (por ejemplo,
  // auto-stop desde Vigilia y start desde provider-lifecycle). Ambas pasan el
  // primer chequeo antes de que termine este snapshot asíncrono. Volver a
  // deduplicar después del await cierra esa carrera; sin esto quedaban dos
  // loops para la misma tab con keys distintas, compitiendo por el mismo JSON.
  const racedExisting = _vigiliaWatchParaOwner(owner);
  if (racedExisting) {
    if (msg.persistent === true || autoContinue) racedExisting.persistent = true;
    if (autoContinue) {
      racedExisting.autoContinueKey = autoContinueKey;
      racedExisting.autoContinueOwned = true;
      racedExisting.cycleScoped = true;
    }
    racedExisting.lastSeenAt = Date.now();
    return {
      ok: true, owned: true, via: 'cdp', reused: true, raced: true,
      provider: racedExisting.owner?.driver || racedExisting.owner?.provider || null,
      target: racedExisting.owner?.tabId != null
        ? `tab:${racedExisting.owner.tabId}`
        : String(racedExisting.owner?.href || racedExisting.owner?.paneId || ''),
    };
  }
  // Persist the first authoritative CDP URL before the watcher loop starts;
  // opening/showing a pane must restore memory even when no tool is running.
  void _vigiliaPersistCdpSessionUrl(owner, probe);

  const key = msg.endpointId
    ? `endpoint:${String(msg.endpointId)}`
    : _vigiliaSessionKey(msg, sender);
  const previous = _vigiliaCdpWatchers.get(key);
  previous?.controller?.abort?.();
  const watch = {
    key, owner, sender,
    ciclo: String(msg.ciclo || ''),
    endpointId: String(msg.endpointId || ''),
    persistent: msg.persistent === true || autoContinue,
    autoContinueKey: autoContinue ? autoContinueKey : '',
    autoContinueOwned: autoContinue,
    cycleScoped: msg.activation === 'generation_start'
      && msg.ciclo !== 'document_bootstrap'
      && msg.ciclo !== 'background_recovery',
    recovered: msg.ciclo === 'background_recovery',
    attachedIdentity: AuroraVigiliaCdpGuard.identity(probe),
    controller: new AbortController(),
    epoch: _auroraSessionEpoch(owner),
    startedAt: Date.now(),
    lastSeenAt: Date.now(),
    baseline: (() => {
      const captured = msg.baselineCaptured === true;
      const published = Array.isArray(msg.baselineTurnIds)
        ? msg.baselineTurnIds.map(value => String(value || '')).filter(Boolean)
        : [];
      const probed = Array.isArray(probe.turnIds)
        ? probe.turnIds.map(value => String(value || '')).filter(Boolean)
        : [];
      const probeIdentity = AuroraVigiliaCdpGuard.identity(probe);
      return {
        captured,
        turnId: captured
          ? String(msg.baselineTurnId || '')
          : String(msg.baselineTurnId || probe.turnId || probe.turnCount || ''),
        turnIds: captured
          ? [...new Set(published)]
          : [...new Set(published.length ? published : (probed.length ? probed : (probe.turnId || probe.turnCount ? [String(probe.turnId || probe.turnCount)] : [])))],
        toolId: captured ? String(msg.baselineToolId || '')
          : String(msg.baselineToolId || probeIdentity.toolId || ''),
        contentFingerprint: captured && !msg.baselineFingerprint
          ? ''
          : String(msg.baselineFingerprint || probeIdentity.contentFingerprint),
      };
    })(),
  };
  _vigiliaCdpWatchers.set(key, watch);
  globalThis.__auroraDebugLog?.('vigilia_watch_started', {
    key, persistent: watch.persistent, cycleScoped: watch.cycleScoped, ciclo: watch.ciclo,
  });
  _auroraRecoveredWatchers.delete(key);
  if (watch.persistent) void _auroraPersistSupervisorState().catch(() => {});
  void _vigiliaShowCdpWatchIndicator(owner, `Aurora: capturando ${String(owner.driver || owner.provider || '')}`)
    .then(indicator => {
      if (!indicator?.ok) _bgMark('vigilia_cdp_watch_indicator_error', indicator?.error || 'unknown');
    }).catch(error => _bgMark('vigilia_cdp_watch_indicator_error', error?.message || String(error)));
  void _vigiliaMonitorCdp(watch).catch(error => {
    _bgMark('vigilia_cdp_watch_error', error?.message || String(error));
  });
  return {
    ok: true, owned: true, via: 'cdp',
    provider: probe.provider || owner.driver || null,
    target: target.tabId ? `tab:${target.tabId}` : target.targetUrl,
  };
}

async function _vigiliaArmReplayContinuation(owner, sender, snapshot = {}, replayId = '') {
  // El resultado de un reproceso se envía por CDP y no atraviesa el submit
  // confiable del content script. Por eso no produce por sí solo un nuevo
  // VIGILIA_CDP_WATCH. Dejar el watcher armado ANTES de entregar el resultado
  // permite capturar la siguiente tool que responda la IA sin recurrir a un
  // observer permanente ni releer tools históricas.
  const identity = AuroraVigiliaCdpGuard.identity(snapshot);
  const published = Array.isArray(snapshot?.turnIds)
    ? snapshot.turnIds.map(value => String(value || '')).filter(Boolean).slice(-200)
    : (identity.turnId ? [String(identity.turnId)] : []);
  const ciclo = `manual-replay-${String(replayId || Date.now().toString(36))}`;
  const watch = await _vigiliaStartCdpWatch({
    type: 'VIGILIA_CDP_WATCH',
    activation: 'generation_start',
    persistent: false,
    ciclo,
    iniciadoEn: Date.now(),
    baselineCaptured: true,
    baselineTurnId: String(snapshot?.turnId || identity.turnId || ''),
    baselineTurnIds: published,
    baselineToolId: String(identity.toolId || ''),
    baselineFingerprint: String(identity.contentFingerprint || ''),
    origen: { ...(owner || {}), ciclo: 'replay_continuation' },
  }, sender);
  if (!watch?.owned) {
    _bgMark('vigilia_replay_continuation_watch_failed', {
      replayId: String(replayId || ''), error: watch?.error || 'watch_not_owned',
    });
  }
  return watch;
}

async function _vigiliaControlAutoContinue(msg, sender) {
  await _vigiliaLoadAutoContinue();
  const owner = {
    windowId: sender?.tab?.windowId ?? null,
    tabId: sender?.tab?.id ?? null,
    frameId: sender?.frameId ?? 0,
    ...(msg.origen || {}),
  };
  const key = _vigiliaAutoContinueKey(owner);
  const action = String(msg.action || 'status');
  let config = _vigiliaAutoContinue.get(key) || null;

  // Lectura pura para el indicador de Aurora: nunca arranca ni corta un watch.
  // Revisa la clave del pane Y la de la conversación: si el usuario prendió >>
  // en la tab real (clave por URL) y ahora ese hilo está en el iframe (clave por
  // pane), el indicador igual debe delatarlo — es el bug de "no se nota".
  if (action === 'peek') {
    const prov = String(owner.driver || owner.provider || owner.sitio || '').trim().toLowerCase() || 'provider';
    let convKey = '';
    try {
      const parsed = new URL(String(owner.conversacion || owner.href || ''));
      convKey = `${prov}|${parsed.origin}${parsed.pathname}`;
    } catch (_) {
      const bare = String(owner.conversacion || owner.href || '').split(/[?#]/, 1)[0];
      if (bare) convKey = `${prov}|${bare}`;
    }
    const hit = (_vigiliaAutoContinue.get(key)?.enabled === true && key)
      || (convKey && convKey !== key && _vigiliaAutoContinue.get(convKey)?.enabled === true && convKey)
      || '';
    const cfg = hit ? _vigiliaAutoContinue.get(hit) : null;
    return {
      ok: true, active: !!hit, key: hit || key,
      prompt: _vigiliaAutoContinuePrompt(cfg?.prompt),
      bleed: hit && hit !== key ? hit : null,
    };
  }

  if (action === 'configure') {
    config = {
      ...(config || {}), key, owner: { ...(config?.owner || {}), ...owner },
      enabled: config?.enabled === true,
      prompt: _vigiliaAutoContinuePrompt(msg.prompt), updatedAt: Date.now(),
    };
    _vigiliaAutoContinue.set(key, config);
    await _vigiliaPersistAutoContinue();
  } else if (action === 'toggle') {
    const enabled = msg.enabled === true;
    if (!enabled) {
      config = {
        ...(config || {}), key, owner: { ...(config?.owner || {}), ...owner },
        enabled: false, prompt: _vigiliaAutoContinuePrompt(msg.prompt || config?.prompt),
        pending: null, updatedAt: Date.now(),
      };
      _vigiliaAutoContinue.set(key, config);
      // Bleed: el >> quedó prendido con OTRA clave (p. ej. la de la conversación
      // en la tab real) y el usuario lo apaga desde el iframe. El peek devolvió
      // esa clave; acá la apagamos también.
      const bleedKey = String(msg.bleedKey || '');
      if (bleedKey && bleedKey !== key) {
        const c = _vigiliaAutoContinue.get(bleedKey);
        if (c?.enabled === true) {
          _vigiliaAutoContinue.set(bleedKey, { ...c, enabled: false, pending: null, updatedAt: Date.now() });
        }
      }
      // Apagar no basta con quitar enabled: si el watcher ya estaba esperando
      // la respuesta a un ">>" (waitingAfterDelivery/generationSeen), su
      // condición de corte natural no se cumple y sigue inyectando "continúa"
      // un turno más. Abortarlo ahora lo detiene en seco.
      const existing = _vigiliaWatchParaOwner(owner);
      if (existing) {
        existing.persistent = false;
        existing.autoContinueOwned = false;
        if (typeof _vigiliaStopCdpWatch === 'function') {
          _vigiliaStopCdpWatch(existing, 'auto_continue_disabled');
        } else {
          try { existing.controller?.abort?.(new DOMException('auto_continue_disabled', 'AbortError')); } catch (_) {}
        }
      }
      await _vigiliaPersistAutoContinue();
      return { ok: true, active: false, prompt: config.prompt, key };
    }
    const snapshot = await _vigiliaCdpSnapshot(owner).catch(error => ({
      ok: false, error: error?.message || String(error),
    }));
    if (!snapshot?.ok) return { ok: false, active: false, error: snapshot?.error || 'CDP snapshot failed' };
    const identity = AuroraVigiliaCdpGuard.identity(snapshot);
    config = {
      ...(config || {}), key, owner: { ...(config?.owner || {}), ...owner },
      enabled: true, prompt: _vigiliaAutoContinuePrompt(msg.prompt || config?.prompt),
      baseline: _vigiliaAutoContinueBaseline(identity, snapshot),
      pending: null, updatedAt: Date.now(),
    };
    _vigiliaAutoContinue.set(key, config);
    await _vigiliaPersistAutoContinue();
  }

  if (!config?.enabled) {
    return { ok: true, active: false, prompt: _vigiliaAutoContinuePrompt(config?.prompt), key };
  }

  // En status (reinyección/reapertura) se usa el checkpoint guardado, no el
  // snapshot actual. Así sólo el último turno posterior puede avanzar y una
  // tool histórica nunca vuelve a ejecutarse.
  const baseline = config.baseline || {};
  const started = await _vigiliaStartCdpWatch({
    type: 'VIGILIA_CDP_WATCH', activation: 'generation_start', persistent: true,
    ciclo: `auto-continue-${Date.now().toString(36)}`,
    baselineCaptured: baseline.captured === true,
    baselineTurnId: String(baseline.turnId || ''),
    baselineTurnIds: Array.isArray(baseline.turnIds) ? baseline.turnIds : [],
    baselineToolId: String(baseline.toolId || ''),
    baselineFingerprint: String(baseline.contentFingerprint || ''),
    origen: owner,
  }, sender);
  if (!started?.owned) {
    // El botón no puede iluminarse como operativo si no hay supervisor.
    config.enabled = false;
    config.pending = null;
    _vigiliaAutoContinue.set(key, config);
    await _vigiliaPersistAutoContinue();
    return { ...started, ok: false, active: false, prompt: config.prompt, key };
  }
  const watch = _vigiliaWatchParaOwner(owner);
  if (watch) {
    watch.autoContinueKey = key;
    watch.autoContinueOwned = true;
    watch.persistent = true;
    if (config.pending?.requestId) void _vigiliaFlushAutoContinuePending(watch).catch(() => {});
  }
  return { ok: true, active: true, prompt: config.prompt, key, watch: started };
}

async function _vigiliaEnsureEndpointWatch(endpoint, sender = {}) {
  // Endpoint heartbeats are passive identity bookkeeping. They must never be
  // allowed to open a debugger session while the provider is idle.
  void sender;
  if (_auroraSessionStopped(endpoint || {})) {
    return { ok: false, stopped: true, error: 'aurora_session_stopped' };
  }
  return { ok: false, ignored: true, reason: 'generation_cycle_required' };
}

function _vigiliaStopCdpWatch(watch, reason = 'stopped', { release = true } = {}) {
  if (!watch) return false;
  globalThis.__auroraDebugLog?.('vigilia_watch_stopped', {
    key: watch.key, reason, persistent: watch.persistent, cycleScoped: watch.cycleScoped,
    ageMs: Date.now() - (watch.startedAt || Date.now()),
  });
  try { watch.controller.abort(new DOMException(reason, 'AbortError')); } catch (_) {}
  if (_vigiliaCdpWatchers.get(watch.key) === watch) _vigiliaCdpWatchers.delete(watch.key);
  const preserveCheckpoint = watch.persistent && reason === 'aurora_server_offline';
  if (preserveCheckpoint) {
    const serial = _auroraSerializableWatch(watch);
    if (serial) _auroraRecoveredWatchers.set(String(watch.key || _auroraSessionKey(watch.owner || {})), serial);
  } else {
    _auroraRecoveredWatchers.delete(String(watch.key || ''));
    // Un stop real (no offline) invalida también cualquier >> que haya
    // quedado en cola para este watch. Sin esto, un "Continúa con el
    // trabajo." pendiente cuando el usuario detiene el turno podía
    // reaparecer y dispararse sobre el próximo turno manual, que no tiene
    // nada que ver con el que se detuvo.
    if (watch.autoContinueKey) {
      const autoConfig = _vigiliaAutoContinue.get(watch.autoContinueKey);
      if (autoConfig?.pending) {
        autoConfig.pending = null;
        autoConfig.updatedAt = Date.now();
        _vigiliaAutoContinue.set(watch.autoContinueKey, autoConfig);
        void _vigiliaPersistAutoContinue().catch(() => {});
      }
    }
  }
  if (watch.persistent) void _auroraPersistSupervisorState().catch(() => {});
  // También limpiar cuando el stop ya quitó el watcher del mapa: en ese caso
  // el finally del monitor no puede asumir que todavía es el propietario.
  void _vigiliaClearCdpWatchIndicator(watch.owner || {}).catch(() => {});
  if (release && globalThis.AuroraCdpDeliver?.soltar) {
    const target = _vigiliaCdpTarget(watch.owner || {});
    void globalThis.AuroraCdpDeliver.soltar(target.urlFragment, { tabId: target.tabId, paneId: target.paneId }).catch(() => {});
  }
  return true;
}
function _vigiliaStopWatchForEndpoint(sender = {}, channelId = '', reason = 'endpoint_release') {
  const channel = String(channelId || '');
  const tabId = Number.isInteger(sender?.tab?.id) ? sender.tab.id : null;
  const frameId = Number(sender?.frameId || 0);
  for (const watch of _vigiliaCdpWatchers.values()) {
    if (!watch || watch.controller?.signal?.aborted) continue;
    // En panes embebidos paneId y channelId son identidades distintas. Un
    // release publica channelId, así que no debe compararse contra paneId.
    if (channel) {
      if (String(watch.owner?.channelId || '') !== channel) continue;
      return _vigiliaStopCdpWatch(watch, reason);
    }
    if (tabId === null || watch.owner?.tabId !== tabId) continue;
    if (Number(watch.owner?.frameId || 0) !== frameId) continue;
    return _vigiliaStopCdpWatch(watch, reason);
  }
  return false;
}
function _vigiliaStopAllCdpWatchers(reason = 'stopped') {
  for (const watch of [..._vigiliaCdpWatchers.values()]) _vigiliaStopCdpWatch(watch, reason);
}

async function _auroraStopTurn(owner = {}, reason = 'user_stop_turn', explicitRequestIds = []) {
  // Stop efímero: invalida exclusivamente el trabajo del turno actual. No
  // añade la página a _auroraStoppedSessions, por lo que el siguiente submit
  // puede armar un watcher nuevo automáticamente.
  const { key, epoch } = _auroraBumpSessionEpoch(owner, reason);
  let executions = 0, cloudRuns = 0, watchers = 0;
  // El pill conoce el requestId visible aunque el service worker se haya
  // recargado y perdido _vigiliaExecutions. Conservarlo permite cancelar el
  // request HTTP vivo directamente en /vigilia/cancelar.
  const backendIds = [...new Set((Array.isArray(explicitRequestIds) ? explicitRequestIds : [explicitRequestIds])
    .map(value => String(value || '').trim()).filter(Boolean))];

  for (const [runKey, run] of [..._vigiliaExecutions.entries()]) {
    if (!_auroraSameSession(run.owner || {}, owner)) continue;
    executions += 1;
    backendIds.push(...(run.requestIds || [run.requestId]).filter(Boolean));
    try { run.controller.abort(new DOMException(reason, 'AbortError')); } catch (_) {}
    if (_vigiliaExecutions.get(runKey) === run) _vigiliaExecutions.delete(runKey);
    _vigiliaRecordRecentHistory(run, 'cancelled', { update: reason });
  }

  for (const [requestId, run] of [..._cloudAskRuns.entries()]) {
    if (!_auroraSameSession(run.owner || {}, owner)) continue;
    cloudRuns += 1;
    try { run.controller.abort(new DOMException(reason, 'AbortError')); } catch (_) {}
    if (_cloudAskRuns.get(requestId) === run) _cloudAskRuns.delete(requestId);
  }

  for (const watch of [..._vigiliaCdpWatchers.values()]) {
    if (!_auroraSameSession(watch.owner || {}, owner)) continue;
    watchers += 1;
    _vigiliaStopCdpWatch(watch, reason, { release: false });
  }

  // Un turno detenido no debe rehidratarse ni continuar multipart/steering.
  for (const [requestId, run] of [..._auroraRecoveredCloudRuns.entries()]) {
    if (_auroraSameSession(run?.owner || {}, owner)) _auroraRecoveredCloudRuns.delete(requestId);
  }
  for (const [watchKey, saved] of [..._auroraRecoveredWatchers.entries()]) {
    if (_auroraSameSession(saved?.owner || {}, owner)) _auroraRecoveredWatchers.delete(watchKey);
  }
  _vigiliaSteeringState.delete(_vigiliaSteeringKey(owner));
  _vigiliaMultipartDeliveries.delete(_vigiliaMultipartKey(owner));
  await _auroraPersistSupervisorState().catch(() => {});

  if (backendIds.length) await _vigiliaCancelBackend([...new Set(backendIds)]).catch(() => null);
  await _vigiliaClearPageIndicator(owner).catch(() => null);

  const target = _vigiliaCdpTarget(owner);
  if (target.tabId || target.targetUrl) {
    await _vigiliaClearDebugIndicator(owner).catch(() => null);
    await _vigiliaClearCdpWatchIndicator(owner).catch(() => null);
    await globalThis.AuroraCdpDeliver?.soltar?.(target.urlFragment, {
      tabId: target.tabId, paneId: target.paneId,
    }).catch(() => null);
  }

  const payload = {
    type: 'AURORA_TURN_STOPPED', key, epoch, reason,
    owner: { ...owner }, executions, cloudRuns, watchers,
  };
  try { chrome.runtime.sendMessage(payload).catch(() => {}); } catch (_) {}
  return { ok: true, stopped: true, turnScoped: true, key, epoch, executions, cloudRuns, watchers };
}

// Chrome muestra un aviso nativo cuando chrome.debugger está adjunto. Si el
// usuario pulsa su acción de cancelar, el detach debe significar "abandonar
// este turno"; de lo contrario el watcher volvería a hacer attach en el poll
// siguiente y parecería que Stop no funciona.
globalThis.__auroraCdpUserDetach = detail => {
  const source = detail?.source || {};
  const paneIds = new Set((detail?.paneIds || []).map(String));
  const owners = new Map();
  const consider = owner => {
    if (!owner) return;
    const tabMatch = Number.isInteger(source?.tabId) && Number(owner.tabId) === Number(source.tabId);
    const paneMatch = paneIds.size > 0 && paneIds.has(String(owner.paneId || ''));
    if (!tabMatch && !paneMatch) return;
    owners.set(_auroraSessionKey(owner), owner);
  };
  for (const watch of _vigiliaCdpWatchers.values()) consider(watch?.owner);
  for (const run of _vigiliaExecutions.values()) consider(run?.owner);
  for (const run of _cloudAskRuns.values()) consider(run?.owner);
  for (const owner of owners.values()) {
    void _auroraStopTurn(owner, 'debugger_cancelled_by_user').catch(() => {});
  }
};

async function _auroraStopSession(owner = {}, reason = 'user_stop') {
  // Invalida primero. Cualquier callback viejo que vuelva después del abort ve
  // un epoch distinto y queda impedido de entregar resultado/feedback.
  const { key, epoch } = _auroraMarkSessionStopped(owner, reason);
  let executions = 0, cloudRuns = 0, watchers = 0;
  const backendIds = [];

  for (const [runKey, run] of [..._vigiliaExecutions.entries()]) {
    if (!_auroraSameSession(run.owner || {}, owner)) continue;
    executions += 1;
    backendIds.push(...(run.requestIds || [run.requestId]).filter(Boolean));
    try { run.controller.abort(new DOMException(reason, 'AbortError')); } catch (_) {}
    if (_vigiliaExecutions.get(runKey) === run) _vigiliaExecutions.delete(runKey);
    _vigiliaRecordRecentHistory(run, 'cancelled', { update: reason });
  }

  for (const [requestId, run] of [..._cloudAskRuns.entries()]) {
    if (!_auroraSameSession(run.owner || {}, owner)) continue;
    cloudRuns += 1;
    try { run.controller.abort(new DOMException(reason, 'AbortError')); } catch (_) {}
    if (_cloudAskRuns.get(requestId) === run) _cloudAskRuns.delete(requestId);
  }

  for (const watch of [..._vigiliaCdpWatchers.values()]) {
    if (!_auroraSameSession(watch.owner || {}, owner)) continue;
    watchers += 1;
    _vigiliaStopCdpWatch(watch, reason, { release: false });
  }

  for (const [requestId, run] of [..._auroraRecoveredCloudRuns.entries()]) {
    if (_auroraSameSession(run?.owner || {}, owner)) _auroraRecoveredCloudRuns.delete(requestId);
  }
  for (const [watchKey, saved] of [..._auroraRecoveredWatchers.entries()]) {
    if (_auroraSameSession(saved?.owner || {}, owner)) _auroraRecoveredWatchers.delete(watchKey);
  }
  await _auroraPersistSupervisorState().catch(() => {});

  _vigiliaSteeringState.delete(_vigiliaSteeringKey(owner));
  _vigiliaPauseState.delete(_vigiliaPauseKey(owner));
  _vigiliaMultipartDeliveries.delete(_vigiliaMultipartKey(owner));

  if (backendIds.length) await _vigiliaCancelBackend([...new Set(backendIds)]).catch(() => null);

  const target = _vigiliaCdpTarget(owner);
  let providerStop = null;
  if (target.tabId || target.targetUrl) {
    providerStop = await globalThis.AuroraCdpDeliver.deliver({ ...target, op: 'stop' })
      .catch(error => ({ ok: false, error: error?.message || String(error) }));
    await globalThis.AuroraCdpDeliver.soltar(target.urlFragment, {
      tabId: target.tabId, paneId: target.paneId,
    }).catch(() => null);
  }

  const payload = {
    type: 'AURORA_SESSION_STOPPED', key, epoch, reason,
    owner: { ...owner }, executions, cloudRuns, watchers,
  };
  try { chrome.runtime.sendMessage(payload).catch(() => {}); } catch (_) {}
  return { ok: true, stopped: true, key, epoch, executions, cloudRuns, watchers, providerStop };
}

async function _auroraRecoverCloudRun(record = {}) {
  // La recuperación automática de Cloud queda deshabilitada: reanudar un run
  // con tool/feedback histórico equivale a reprocesar. El único reproceso
  // permitido es el botón manual, que usa VIGILIA_REPROCESAR_CDP.
  if (record?.manual !== true) return false;
  const requestId = String(record.requestId || '');
  if (!requestId || record.completed === true || _cloudAskRuns.has(requestId)) return false;
  const owner = record.owner || {};
  if (_auroraSessionStopped(owner) || Number(record.epoch || 0) !== _auroraSessionEpoch(owner)) {
    _auroraRecoveredCloudRuns.delete(requestId);
    await _auroraPersistSupervisorState().catch(() => {});
    return false;
  }
  const controller = new AbortController();
  const remaining = Number(record.resumeState?.deadlineAt || 0) - Date.now();
  const timeoutMs = Math.max(5000, Math.min(Number(record.timeoutMs || 180000), remaining > 0 ? remaining : 5000));
  const run = {
    ...record, requestId, controller, owner,
    epoch: Number(record.epoch || _auroraSessionEpoch(owner)),
    timeoutMs, resumeState: { ...(record.resumeState || {}) },
  };
  _cloudAskRuns.set(requestId, run);
  try {
    const recoveryPromise = globalThis.AuroraCloudAskSupervisor.run({
      requestId,
      urlFragment: String(record.urlFragment || ''),
      targetUrl: String(record.targetUrl || ''),
      paneId: String(record.paneId || ''),
      tabId: Number.isInteger(record.tabId) ? record.tabId : null,
      timeoutMs,
      arranqueMs: Math.max(3000, Math.min(Number(record.arranqueMs || 45000), timeoutMs)),
      signal: controller.signal,
      resumeState: { ...(record.resumeState || {}) },
      onCheckpoint: checkpoint => {
        if (!_auroraRunAlive(run) || checkpoint?.submitted !== true) return;
        run.resumeState = { ...checkpoint };
        _auroraRecoveredCloudRuns.set(requestId, { ...record, requestId, resumeState: { ...checkpoint } });
        return _auroraPersistSupervisorState().catch(() => {});
      },
      onProgress: detail => {
        if (!_auroraRunAlive(run)) return;
        try { chrome.runtime.sendMessage({ type: 'AURORA_CLOUD_CDP_PROGRESS', ...detail, recovered: true }).catch(() => {}); } catch (_) {}
      },
    });
    run.promise = recoveryPromise;
    const result = await recoveryPromise;
    if (!_auroraRunAlive(run)) return false;
    _auroraRecoveredCloudRuns.set(requestId, {
      ...record, requestId, completed: true, completedAt: Date.now(), result: { ...result, requestId },
    });
    try {
      chrome.runtime.sendMessage({
        type: 'AURORA_CLOUD_CDP_PROGRESS', requestId, phase: 'completed',
        text: String(result?.text || ''), result: { ...result, requestId }, recovered: true, ts: Date.now(),
      }).catch(() => {});
    } catch (_) {}
    return true;
  } catch (error) {
    if (_auroraRunAlive(run)) {
      const result = { ok: false, text: '', reason: 'cdp_supervisor_error', error: error?.message || String(error), requestId };
      _auroraRecoveredCloudRuns.set(requestId, { ...record, requestId, completed: true, completedAt: Date.now(), result });
    }
    return false;
  } finally {
    if (_cloudAskRuns.get(requestId) === run) _cloudAskRuns.delete(requestId);
    await _auroraPersistSupervisorState().catch(() => {});
  }
}

async function _auroraRecoverPersistentSupervision(reason = 'runtime_ready') {
  await _auroraRestoreSupervisorState();
  // Trigger-only invariant: a service-worker restart or websocket reconnect is
  // not a generation edge. Old watcher checkpoints are discarded rather than
  // reattaching chrome.debugger to idle tabs. Tool execution records/cloud ACKs
  // retain their independent durability rules in _auroraRestoreSupervisorState.
  const staleWatchers = _auroraRecoveredWatchers.size;
  if (staleWatchers) {
    _auroraRecoveredWatchers.clear();
    _bgMark('cdp_supervisor_watchers_discarded', `${reason}:${staleWatchers}`);
    await _auroraPersistSupervisorState().catch(() => {});
  }
  // >> sí representa una autorización explícita y durable del usuario. A
  // diferencia de un watcher ordinario, puede reconstruirse desde su baseline
  // guardado al volver el servidor/worker. Se elimina el tabId antiguo para
  // resolver por URL/pane y no tocar una pestaña cuyo ID haya sido reciclado.
  await _vigiliaLoadAutoContinue().catch(() => false);
  const active = [..._vigiliaAutoContinue.values()].filter(config => config?.enabled === true);
  // Resolve the current tab ID from its canonical URL before starting a
  // recovered watcher. An anonymous `tab?:0:document` key cannot be matched
  // to the real tab, and duplicate watchers compete for the same conversation.
  const openTabs = await chrome.tabs.query({}).catch(() => []);
  const canonical = value => {
    try { const u = new URL(String(value || '')); return `${u.origin}${u.pathname.replace(/\/$/, '')}`; }
    catch (_) { return ''; }
  };
  const resumed = await Promise.allSettled(active.map(config => {
    const saved = config.owner || {};
    const desired = canonical(saved.href);
    const tab = desired ? openTabs.find(t => canonical(t.url) === desired) : null;
    if (!tab) return Promise.resolve({ ok: false, owned: false, error: 'conversation_tab_not_open' });
    const owner = { ...saved, tabId: tab.id, windowId: tab.windowId, frameId: 0 };
    return _vigiliaControlAutoContinue({ action: 'status', origen: owner }, { tab, frameId: 0 });
  }));
  const watchers = resumed.filter(item => item.status === 'fulfilled' && item.value?.watch?.owned).length;
  if (active.length) _bgMark('vigilia_auto_continue_recovered', { reason, active: active.length, watchers });
  return { watchers, clouds: 0, autoContinue: active.length };
}

async function _vigiliaPromoteRegisteredEndpoints(_reason = 'registry') {
  // Conservado sólo como compatibilidad de nombres. Registrar endpoints no
  // autoriza un attach: el único camino de activación es un ciclo nuevo con
  // activation='generation_start'.
  return [];
}

async function _vigiliaRequestEndpointHeartbeats(reason = 'background_request') {
  const endpoints = await globalThis.AuroraEndpointRegistry?.list?.() || [];
  const requests = endpoints
    .filter(endpoint => Number.isInteger(endpoint?.tabId) && Number(endpoint.frameId || 0) === 0)
    .map(endpoint => chrome.tabs.sendMessage(endpoint.tabId, {
      type: 'AURORA_ENDPOINT_HEARTBEAT_REQUEST', reason,
    }).catch(() => null));
  if (requests.length) await Promise.allSettled(requests);
  return requests.length;
}

async function _vigiliaPromoteRegisteredEndpointsWithRetry(_reason = 'registry') {
  // Compatibilidad de API solamente; no existe promoción automática.
  return [];
}

// El _favicon especial de MV3 (con el permiso "favicon" declarado) evita
// pegarle a la red directamente por cada ícono -- Chrome lo resuelve desde su
// propia caché de favicons.
function _homeFaviconUrl(pageUrl) {
  return `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=16`;
}

function _homeBookmarkNode(node) {
  if (node.url) {
    if (!/^https?:/i.test(node.url)) return null;
    return { id: node.id, title: node.title || node.url, url: node.url, favIconUrl: _homeFaviconUrl(node.url) };
  }
  const children = (node.children || []).map(_homeBookmarkNode).filter(Boolean);
  if (!children.length) return null;
  return { id: node.id, title: node.title || 'Carpeta', children };
}

// La barra real, en el orden en que el usuario la tiene organizada -- no
// "más reciente primero" (eso es lo que hacía bookmarks.getRecent, y quedaba
// invertido respecto a como cualquiera espera ver su propia barra). Si la
// barra de bookmarks está vacía, cae a la primera carpeta de nivel superior
// que sí tenga contenido (típicamente "Otros favoritos").
function _homeBookmarkBar(tree) {
  const top = tree?.[0]?.children || [];
  // Chromium expone la barra como la primera raíz, pero sus IDs no forman
  // parte del contrato y cambian entre Chrome, Edge, Brave y perfiles.
  // Nunca asumir el histórico "1". Si la barra está vacía, cae a la primera
  // raíz con contenido (Otros favoritos/Favoritos móviles, según navegador).
  const primary = top[0];
  const bar = (primary?.children || []).length > 0
    ? primary
    : top.find(node => (node.children || []).length > 0);
  return (bar?.children || []).map(_homeBookmarkNode).filter(Boolean);
}

async function _homeOptionalBrowserData(name, read, fallback, errors, capabilities) {
  try {
    const value = await read();
    capabilities[name] = true;
    return value;
  } catch (error) {
    capabilities[name] = false;
    errors[name] = error?.message || String(error);
    return fallback;
  }
}

async function _homeBrowserWindowId(msg, sender) {
  const explicit = Number(msg?.__auroraContext?.windowId);
  if (Number.isInteger(explicit)) {
    try {
      const window = await chrome.windows.get(explicit);
      if (window?.type === 'normal') return explicit;
    } catch (_) {}
  }
  if (Number.isInteger(sender?.tab?.windowId)) return sender.tab.windowId;
  try {
    const focused = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (Number.isInteger(focused?.id)) return focused.id;
  } catch (_) {}
  return null;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Download Router answers its own AURORA_DL_* messages. Do not race it
  // with this legacy listener's generic 'Mensaje desconocido' response.
  if (typeof msg?.type === 'string' && msg.type.startsWith('AURORA_DL_')) return false;
  // The Vesper companion owns these messages; never race its asynchronous reply.
  if (typeof msg?.type === 'string' && msg.type.startsWith('vesper-')) return false;

  // Un único dueño de la respuesta: un listener separado perdía la carrera
  // contra "Mensaje desconocido" mientras esperaba la escritura en SQLite.
  if (msg?.type === 'AURORA_CAPTURE_POPUP_PAGE') {
    if (![chrome.runtime.getURL('capture-popup.html'), chrome.runtime.getURL('sidepanel.html')]
      .includes(sender.url?.split('?')[0])) {
      sendResponse({ success: false, error: 'Solo el capturador de Aurora puede solicitar esta captura.' });
      return false;
    }
    getActiveUserTab({ tabId: msg.tabId })
      .then(tab => tab ? capturePageContextForTab(tab) : Promise.reject(new Error('No hay pestaña web seleccionada')))
      .then(data => sendResponse({ success: true, ...data }))
      .catch(error => sendResponse({ success: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg?.type === 'AURORA_ARM_EXPLICIT_RELOAD') {
    _armExplicitReload()
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_CAPTURE_SELF_RECT') {
    const tabId = Number(sender?.tab?.id);
    if (!Number.isInteger(tabId)) {
      sendResponse({ success: false, error: 'La superficie Aurora no está alojada en una pestaña capturable.' });
      return false;
    }
    AuroraPageAgent.capturar(tabId, msg.rect || null)
      .then(data => sendResponse({ success: true, tabId, ...data }))
      .catch(error => sendResponse({ success: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_SAVE_AUTH') {
    const { token } = msg;
    _auroraToken = token || null;
    connectExtWs({ force: true, reason: 'auth_updated' }).catch(() => {});
    sendResponse({ ok: true });
    return true;
  }

  const _vigiliaTipo = msg.type || msg.tipo;
  if (_vigiliaTipo === 'AURORA_VESPER_SCRATCHPAD_OPEN') {
    _openVesperScratchpadPanel(sender).then(sendResponse)
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }
  if (_vigiliaTipo === 'AURORA_VESPER_SCRATCHPAD_WINDOW') {
    _openVesperScratchpadWindow().then(sendResponse)
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }
  if (_vigiliaTipo === 'AURORA_VESPER_SCRATCHPAD_API') {
    _vesperScratchpadApi(msg, sender).then(sendResponse)
      .catch(() => sendResponse({ ok: false, error: 'backend.unreachable' }));
    return true;
  }
  if (_vigiliaTipo === 'AURORA_VESPER_SCRATCHPAD_PAIR') {
    _vesperScratchpadPair(msg, sender).then(sendResponse)
      .catch(() => sendResponse({ ok: false, error: 'backend.unreachable' }));
    return true;
  }
  if (_vigiliaTipo === 'VIGILIA_INCIDENCIA') {
    _vigiliaIncidencia({ ...(msg.datos || {}), proveedor: msg.datos?.proveedor || _vigiliaProveedorDe(sender) });
    sendResponse({ ok: true });
    return false;
  }
  if (_vigiliaTipo === 'VIGILIA_PROGRESS') {
    _emitVigiliaProgress(msg, sender, msg.phase || 'executing', msg.detail || {});
    sendResponse({ ok: true });
    return false;
  }

  if (_vigiliaTipo === 'VIGILIA_CDP_WATCH') {
    _vigiliaStartCdpWatch(msg, sender).then(sendResponse);
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_AUTO_CONTINUE_CDP') {
    _vigiliaControlAutoContinue(msg, sender)
      .then(sendResponse)
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_MSG_TIMING_CDP') {
    _messageTimingReady
      .then(async () => {
        const owner = {
          tabId: sender?.tab?.id ?? null,
          frameId: sender?.frameId ?? 0,
          ...(msg.origen || {}),
        };
        const key = _vigiliaAutoContinueKey(owner);
        if (String(msg.action) === 'set') {
          const perTab = { ..._messageTiming.perTab };
          const entry = { ...(perTab[key] || {}) };
          for (const field of ['toolDelayMs', 'autoContinueDelayMs']) {
            if (!msg.config || !(field in msg.config)) continue;
            if (msg.config[field] == null) delete entry[field];
            else entry[field] = _clampDelay(msg.config[field]);
          }
          if (Object.keys(entry).length) perTab[key] = entry;
          else delete perTab[key];
          _messageTiming = _normalizeMessageTiming({ ..._messageTiming, perTab });
          // Si se cambia el retardo de tool y ya no es manual, cancelar
          // cualquier aprobación pendiente para que el ciclo continúe.
          const nuevoToolDelay = entry.toolDelayMs ?? _messageTiming.toolDelayMs;
          if (nuevoToolDelay !== -1) _vigiliaCancelManualApproval(owner);
          await _persistMessageTiming();
        }
        sendResponse({
          ok: true,
          global: { toolDelayMs: _messageTiming.toolDelayMs, autoContinueDelayMs: _messageTiming.autoContinueDelayMs },
          tab: _messageTiming.perTab[key] || {},
        });
      })
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_STEERING_PROMPTS_CDP') {
    _steeringPromptsAction(msg)
      .then(sendResponse)
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_STEERING_MODE') {
    const mode = String(msg.mode || '');
    const tabId = Number(msg.tabId);
    const frameId = Number(msg.frameId);
    const ownerWindowId = Number(msg.__auroraContext?.windowId);
    if (!['preserve', 'next_tool', 'after_chain'].includes(mode)
        || !Number.isInteger(tabId)) {
      sendResponse({ ok: false, error: 'invalid steering target or mode' });
      return false;
    }
    chrome.tabs.get(tabId).then(tab => {
      if (Number.isInteger(ownerWindowId) && tab.windowId !== ownerWindowId) {
        throw new Error('target tab belongs to another Aurora window');
      }
      const options = Number.isInteger(frameId) && frameId >= 0 ? { frameId } : undefined;
      return chrome.tabs.sendMessage(tabId, { type: 'VIGILIA_STEERING_MODE', mode }, options);
    }).then(result => sendResponse(result || { ok: false, error: 'relay did not acknowledge mode' }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_MULTIPART_CARGAR'
      || _vigiliaTipo === 'VIGILIA_MULTIPART_GUARDAR'
      || _vigiliaTipo === 'VIGILIA_MULTIPART_LIMPIAR') {
    const channelId = String(msg.channelId || '').trim();
    if (!channelId) {
      sendResponse({ ok: false, error: 'missing channelId' });
      return false;
    }
    const path = _vigiliaTipo === 'VIGILIA_MULTIPART_CARGAR' ? 'cargar'
      : _vigiliaTipo === 'VIGILIA_MULTIPART_GUARDAR' ? 'guardar' : 'limpiar';
    const body = _vigiliaTipo === 'VIGILIA_MULTIPART_GUARDAR'
      ? { channelId, estado: msg.estado } : { channelId };
    _vigiliaMultipartRequest(path, body)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (_vigiliaTipo === 'AURORA_CONTROL_CANCEL_EXECUTION') {
    const requestedId = String(msg.requestId || msg.id || '');
    const context = msg.__auroraContext && typeof msg.__auroraContext === 'object'
      ? msg.__auroraContext : {};
    if (!requestedId) {
      sendResponse({ ok: false, cancelled: false, error: 'missing_request_id' });
      return false;
    }
    const entry = [..._vigiliaExecutions.entries()]
      .find(([, value]) => value.requestId === requestedId);
    if (!entry) {
      sendResponse({ ok: true, cancelled: false, reason: 'idle' });
      return false;
    }
    const [key, run] = entry;
    const authorization = _vigiliaControlCancelAuthorization(run, context);
    if (!authorization.ok) {
      sendResponse({ ok: false, cancelled: false, error: authorization.error });
      return false;
    }
    run.controller.abort(new DOMException('cancelled_by_control_center', 'AbortError'));
    _vigiliaRecordRecentHistory(run, 'cancelled', { update: 'cancelled_by_control_center' });
        _vigiliaExecutions.delete(key);
    void _auroraPersistSupervisorState().catch(() => {});
    _emitVigiliaProgress(
      { ...msg, id: run.requestId, tool: run.tool, origen: run.owner },
      { tab: { id: run.owner?.tabId, windowId: run.owner?.windowId }, frameId: run.owner?.frameId },
      'cancelled', { update: 'cancelled_by_control_center' },
    );

    _vigiliaCancelBackend(run.requestIds || [run.requestId])
      .then(backend => sendResponse({
        ok: true, cancelled: true, requestId: run.requestId,
        backend_cancelled: backend?.cancelled || [],
        backend_cancel_ok: backend?.ok !== false,
      }))
      .catch(() => sendResponse({ ok: true, cancelled: true, requestId: run.requestId }));
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_CANCEL_EXECUTION') {
    const requestedId = String(msg.requestId || msg.id || '');
    let entry = requestedId
      ? [..._vigiliaExecutions.entries()].find(([, value]) => value.requestId === requestedId)
      : null;
    if (!entry) {
      const key = _vigiliaSessionKey(msg, sender);
      const run = _vigiliaExecutions.get(key);
      if (run) entry = [key, run];
    }
    if (!entry) {
      sendResponse({ ok: true, cancelled: false, reason: 'idle' });
      return false;
    }
    const [key, run] = entry;
    const ownerWindowId = Number(msg.__auroraContext?.windowId);
    if (Number.isInteger(ownerWindowId) && Number(run.owner?.windowId) !== ownerWindowId) {
      sendResponse({ ok: false, cancelled: false, error: 'execution belongs to another Aurora window' });
      return false;
    }
    run.controller.abort(new DOMException('cancelled_by_session', 'AbortError'));
    _vigiliaRecordRecentHistory(run, 'cancelled', { update: 'cancelled_by_session' });
        _vigiliaExecutions.delete(key);
    void _auroraPersistSupervisorState().catch(() => {});
    _emitVigiliaProgress(
      { ...msg, id: run.requestId, tool: run.tool, origen: run.owner },
      { tab: { id: run.owner?.tabId, windowId: run.owner?.windowId }, frameId: run.owner?.frameId },
      'cancelled', { update: 'cancelled_by_session' },
    );

    _vigiliaCancelBackend(run.requestIds || [run.requestId])
      .then(backend => sendResponse({
        ok: true, cancelled: true, requestId: run.requestId,
        backend_cancelled: backend?.cancelled || [],
        backend_cancel_ok: backend?.ok !== false,
      }))
      .catch(() => sendResponse({ ok: true, cancelled: true, requestId: run.requestId }));
    return true;
  }

  if (_vigiliaTipo === 'AURORA_TURN_STOP_CDP') {
    const owner = {
      windowId: sender?.tab?.windowId ?? msg.__auroraContext?.windowId ?? null,
      tabId: sender?.tab?.id ?? msg.origen?.tabId ?? null,
      frameId: sender?.frameId ?? msg.origen?.frameId ?? 0,
      ...(msg.origen || {}),
    };
    const requestId = String(msg.requestId || msg.id || '').trim();
    _auroraStopTurn(owner, String(msg.reason || 'user_stop_turn'), requestId ? [requestId] : [])
      .then(sendResponse)
      .catch(error => sendResponse({ ok: false, stopped: false, turnScoped: true, error: error?.message || String(error) }));
    return true;
  }

  if (_vigiliaTipo === 'AURORA_SESSION_STOP_CDP') {
    const owner = {
      windowId: sender?.tab?.windowId ?? msg.__auroraContext?.windowId ?? null,
      tabId: sender?.tab?.id ?? msg.origen?.tabId ?? null,
      frameId: sender?.frameId ?? msg.origen?.frameId ?? 0,
      ...(msg.origen || {}),
    };
    _auroraStopSession(owner, String(msg.reason || 'user_stop'))
      .then(sendResponse)
      .catch(error => sendResponse({ ok: false, stopped: false, error: error?.message || String(error) }));
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_STEERING_SET_CDP') {
    const owner = {
      windowId: sender?.tab?.windowId ?? null,
      tabId: sender?.tab?.id ?? null,
      frameId: sender?.frameId ?? 0,
      ...(msg.origen || {}),
    };
    if (_auroraSessionStopped(owner)) {
      sendResponse({ ok: false, stopped: true, error: 'aurora_session_stopped' });
      return true;
    }
    const text = String(msg.text || '').trim();
    const action = String(msg.action || 'attach');
    if (!text) {
      sendResponse({ ok: false, error: 'Mensaje vacío' });
      return true;
    }
    if (action !== 'attach' && action !== 'replace') {
      sendResponse({ ok: false, error: 'acción de steering desconocida' });
      return true;
    }
    (async () => {
      // "Adjuntar" existía sólo como "guardar para la próxima tool" -- si la
      // conversación está libre (nada ejecutando y el último mensaje visible
      // no es un pedido de tool) nunca iba a llegar ninguna tool, y el texto
      // quedaba en cola para siempre sin que la IA lo viera. Ahora, si detecta
      // que está libre, lo manda directo al chat como mensaje normal.
      const executing = [..._vigiliaExecutions.values()].some(run => _auroraSameSession(run.owner || {}, owner));
      let busy = executing;
      const target = _vigiliaCdpTarget(owner);
      if (!busy && (target.tabId || target.targetUrl)) {
        const snapshot = await _vigiliaCdpSnapshot(owner).catch(() => null);
        busy = snapshot?.generating === true || snapshot?.hallazgo?.ok === true;
      }
      if (busy) {
        _vigiliaSetSteering(owner, text);
        sendResponse({ ok: true, mode: 'next_tool', chars: text.length, queuedChars: text.length });
        return;
      }
      const delivery = await globalThis.AuroraCdpDeliver.deliverFeedback({
        ...target, text,
        requestId: `attach-now-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        internal: false,
      }).catch(error => ({ ok: false, error: error?.message || String(error) }));
      if (delivery?.ok) {
        sendResponse({ ok: true, mode: 'sent_now', chars: text.length, queuedChars: 0 });
        return;
      }
      // Si el envío directo falla (composer ocupado, target perdido, etc.) no
      // se pierde el mensaje: cae al comportamiento de siempre, en cola.
      _vigiliaSetSteering(owner, text);
      sendResponse({
        ok: true, mode: 'next_tool', chars: text.length, queuedChars: text.length,
        fallback: true, fallbackError: delivery?.error || 'unknown',
      });
    })();
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_STEERING_GET_CDP') {
    const owner = {
      windowId: sender?.tab?.windowId ?? null,
      tabId: sender?.tab?.id ?? null,
      frameId: sender?.frameId ?? 0,
      ...(msg.origen || {}),
    };
    const entry = _vigiliaSteeringActual(owner);
    sendResponse({
      ok: true,
      queuedText: entry?.text || '',
      queuedChars: entry?.text?.length || 0,
      mode: entry?.mode || 'preserve',
    });
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_STEERING_CANCEL_CDP') {
    const owner = {
      windowId: sender?.tab?.windowId ?? null,
      tabId: sender?.tab?.id ?? null,
      frameId: sender?.frameId ?? 0,
      ...(msg.origen || {}),
    };
    _vigiliaSetSteering(owner, '');
    sendResponse({ ok: true, mode: 'preserve', queuedChars: 0, queuedText: '' });
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_CANCEL_REQUEST') {
    _vigiliaCancelBackend([String(msg.requestId || '')]).then(sendResponse);
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_APPROVAL_DECIDE') {
    (async () => {
      try {
        await _ensureToken();
        const id = encodeURIComponent(String(msg.id || ''));
        const r = await _auroraFetchLocal(`/mcp/approvals/${id}/decide`, {
          method: 'POST', headers: _hdrs(),
          body: JSON.stringify({ decision: msg.decision === 'allow' ? 'allow' : 'deny' }),
        });
        sendResponse(r.ok ? await r.json() : { ok: false, error: `Aurora respondió ${r.status}` });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_COPIAR_PROMPT_AGENTICO') {
    copiarPromptAgentico()
      .then(r => sendResponse({ ok: true, chars: r.chars }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_TERMINAL_MIRROR_OPEN') {
    (async () => {
      try {
        await _ensureToken();
        let label = '';
        try { label = new URL(sender?.tab?.url || '').hostname.replace(/^www\./, ''); } catch (_) {}
        const session = `${sender?.tab?.id ?? 'general'}-${sender?.frameId ?? 0}`;
        const r = await _auroraFetchLocal('/terminal-mirror/open', {
          method: 'POST', headers: _hdrs(), body: JSON.stringify({ session, label }),
        });
        sendResponse(r.ok ? await r.json() : { ok: false, error: `Aurora respondió ${r.status}` });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_PAUSE_CDP') {
    const owner = {
      windowId: sender?.tab?.windowId ?? null,
      tabId: sender?.tab?.id ?? null,
      frameId: sender?.frameId ?? 0,
      ...(msg.origen || {}),
    };
    _vigiliaSetPausa(owner, true);
    sendResponse({ ok: true, mode: 'paused' });
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_RESUME_CDP') {
    const owner = {
      windowId: sender?.tab?.windowId ?? null,
      tabId: sender?.tab?.id ?? null,
      frameId: sender?.frameId ?? 0,
      ...(msg.origen || {}),
    };
    _vigiliaSetPausa(owner, false);
    _auroraClearSessionStop(owner);
    sendResponse({ ok: true, mode: 'resume', stopped: false });
    return true;
  }

  // Modo manual: el usuario presionó Reprocesar mientras el ciclo espera
  // aprobación. Desbloquea la promesa pendiente para que ejecute la tool.
  if (_vigiliaTipo === 'VIGILIA_MANUAL_APPROVE_CDP') {
    const owner = {
      windowId: sender?.tab?.windowId ?? null,
      tabId: sender?.tab?.id ?? null,
      frameId: sender?.frameId ?? 0,
      ...(msg.origen || {}),
    };
    const granted = _vigiliaGrantManualApproval(owner);
    sendResponse({ ok: true, granted });
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_QUICK_PROMPT_CDP') {
    (async () => {
      const owner = {
        windowId: sender?.tab?.windowId ?? null,
        tabId: sender?.tab?.id ?? null,
        frameId: sender?.frameId ?? 0,
        ...(msg.origen || {}),
      };
      if (_auroraSessionStopped(owner)) {
        sendResponse({ ok: false, stopped: true, error: 'aurora_session_stopped' });
        return;
      }
      const target = _vigiliaCdpTarget(owner);
      const texto = String(msg.text || '').trim();
      if (!texto) {
        sendResponse({ ok: false, error: 'Prompt vacío' });
        return;
      }
      if (!target.tabId && !target.targetUrl) {
        sendResponse({ ok: false, error: 'missing CDP session identity' });
        return;
      }
      const delivery = await globalThis.AuroraCdpDeliver.deliverFeedback({
        ...target,
        text: texto,
        requestId: String(msg.id || ''),
        internal: false,
      }).catch(error => ({ ok: false, error: error?.message || String(error) }));
      sendResponse(delivery);
    })();
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_STOP_GENERATION_CDP') {
    (async () => {
      const owner = {
        windowId: sender?.tab?.windowId ?? null,
        tabId: sender?.tab?.id ?? null,
        frameId: sender?.frameId ?? 0,
        ...(msg.origen || {}),
      };
      const target = _vigiliaCdpTarget(owner);
      if (!target.tabId && !target.targetUrl) {
        sendResponse({ ok: false, error: 'missing CDP session identity' });
        return;
      }
      const delivery = await globalThis.AuroraCdpDeliver.deliver({
        ...target,
        op: 'stop',
      }).catch(error => ({ ok: false, error: error?.message || String(error) }));
      sendResponse(delivery);
    })();
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_REPROCESAR_CDP') {
    let replayRespondido = false;
    const responderReplay = respuesta => {
      if (replayRespondido) return false;
      replayRespondido = true;
      try { sendResponse(respuesta); return true; }
      catch (error) {
        _bgMark('vigilia_replay_response_failed', error?.message || String(error));
        return false;
      }
    };
    (async () => {
      const owner = {
        windowId: sender?.tab?.windowId ?? null,
        tabId: sender?.tab?.id ?? null,
        frameId: sender?.frameId ?? 0,
        ...(msg.origen || {}),
      };
      if (msg.userInitiated !== true) {
        responderReplay({ ok: false, error: 'manual_replay_required' });
        return;
      }
      if (_auroraSessionStopped(owner)) {
        responderReplay({ ok: false, stopped: true, error: 'aurora_session_stopped' });
        return;
      }
      if (_vigiliaEstaPausado(owner)) {
        responderReplay({ ok: false, error: 'El ciclo está pausado' });
        return;
      }
      const target = _vigiliaCdpTarget(owner);
      if (!target.tabId && !target.targetUrl) {
        responderReplay({ ok: false, error: 'missing CDP session identity' });
        return;
      }

      // Reprocesar la última tool real, incluso si ya fue procesada antes.
      // Multipart tiene su propio flujo; este botón no continúa partes pendientes.
      const snapshot = await globalThis.AuroraCdpDeliver.deliver({
        ...target,
        op: 'search_tool_last',
      }).catch(error => ({ ok: false, error: error?.message || String(error) }));
      if (!snapshot?.ok || !snapshot.hallazgo?.ok) {
        const invalido = snapshot?.hallazgo;
        if (!invalido?.error) {
          responderReplay({ ok: false, error: snapshot?.error || 'No se encontró la última tool' });
          return;
        }
        // Reprocesar también cierra el ciclo cuando la última petición está
        // mal formada: el diagnóstico debe volver al composer de la IA para
        // que ésta reconstruya la tool, no quedarse sólo en el HUD de Aurora.
        const conversation = String(snapshot.conversation || owner.conversacion || '');
        const anchor = String(snapshot.turnId || '');
        const material = String(snapshot.code || snapshot.text || invalido.bruto || invalido.error || '');
        const requestId = `replay-invalid-${_vigiliaTextFingerprint(`${conversation}\n${anchor}\n${material}`)}`;
        const feedbackText = _vigiliaJsonRepairFeedback(invalido, snapshot);
        // El feedback de reparación puede provocar que la IA emita enseguida
        // la tool corregida. Armar el ciclo antes de pulsar Submit por CDP evita
        // perder esa generación ultrarrápida.
        await _vigiliaArmReplayContinuation(owner, sender, snapshot, requestId);
        const feedbackTarget = {
          ...target,
          text: feedbackText,
          requestId,
          internal: true,
        };
        let feedback = await globalThis.AuroraCdpDeliver.deliverFeedback(feedbackTarget)
          .catch(error => ({ ok: false, error: error?.message || String(error) }));
        if (!feedback?.ok) {
          await _vigiliaPause(650);
          feedback = await globalThis.AuroraCdpDeliver.deliverFeedback(feedbackTarget)
            .catch(error => ({ ok: false, error: error?.message || String(error) }));
        }
        const forwarded = feedback?.ok === true;
        responderReplay({
          ok: forwarded,
          replayErrorDelivered: forwarded,
          repairFeedbackDelivered: forwarded,
          turno: anchor,
          feedback,
          error: forwarded ? null : (feedback?.error || snapshot?.error || invalido.error),
        });
        return;
      }
      const hallazgo = snapshot.hallazgo;
      const conversation = String(snapshot.conversation || owner.conversacion || '');
      const anchor = String(snapshot.turnId || '');
      // Para replay manual usamos un ID nuevo y único en cada clic. No debe
      // chocar con el guard de la tool original ya procesada.
      const requestId = `replay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      // Cancelar ejecuciones estancadas antes de re-ejecutar.
      await _vigiliaCancelarEstancados(owner, requestId);
      // El reproceso no es parte del ciclo automático original, pero la
      // respuesta que genere la IA después de recibir el resultado sí puede
      // contener otra tool. Rearmar desde el snapshot actual conserva esa
      // cadena sin convertir Reprocesar en un watcher ocioso permanente.
      await _vigiliaArmReplayContinuation(owner, sender, snapshot, requestId);
      const request = {
        type: 'VIGILIA_EJECUTAR',
        id: requestId,
        ...(hallazgo.tools
          ? { tools: hallazgo.tools, rejected: hallazgo.rejected || [] }
          : { tool: hallazgo.tool, args: hallazgo.args || {} }),
        bruto: hallazgo.bruto || '',
        repairNotice: _vigiliaJsonRepairedNotice(hallazgo),
        origen: { ...owner, conversacion: conversation, ciclo: 'replay_cdp', replayId: anchor },
      };
      const result = await _vigiliaExecuteRequest(request, sender, {
        deliverCdp: true,
        deliverImagesCdp: true,
        forceReplay: true,
      });
      if (result?.ok === false) {
        if (result.deliveredByCdp === true) {
          responderReplay({
            ok: true,
            replayErrorDelivered: true,
            tool: hallazgo.tools ? `${hallazgo.tools.length} tools` : hallazgo.tool,
            turno: anchor,
            result,
            feedback: { ok: true, reused: true },
            error: null,
          });
          return;
        }
        const feedbackText = String(result.feedback || `[Aurora: reprocesado fallido]\n${String(result.error || 'Error desconocido')}`);
        const feedback = await globalThis.AuroraCdpDeliver.deliverFeedback({
          ..._vigiliaCdpTarget(owner),
          text: feedbackText,
          requestId: `${requestId}:error`,
          internal: false,
        }).catch(error => ({ ok: false, error: error?.message || String(error) }));
        const forwarded = feedback?.ok === true;
        responderReplay({
          ok: forwarded,
          replayErrorDelivered: forwarded,
          tool: hallazgo.tools ? `${hallazgo.tools.length} tools` : hallazgo.tool,
          turno: anchor,
          result,
          feedback,
          error: forwarded ? null : (feedback?.error || result.error || 'No se pudo enviar el error al relay'),
        });
        return;
      }
      responderReplay({
        ok: true,
        tool: hallazgo.tools ? `${hallazgo.tools.length} tools` : hallazgo.tool,
        turno: anchor,
        result,
        error: null,
      });
    })().catch(error => {
      const detail = error?.message || String(error);
      _bgMark('vigilia_replay_unhandled', detail);
      responderReplay({ ok: false, kind: 'replay_internal_error', error: detail });
    });
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_EJECUTAR') {
    // La ejecución automática sólo puede originarse dentro de
    // _vigiliaMonitorCdp, después de observar generating=false -> true y un
    // JSON válido del snapshot actual. Rechazar este canal directo evita que
    // una instancia legacy/DOM o un content script viejo ejecute una tool al
    // reinjectar o recargar la extensión.
    _bgMark('vigilia_direct_execute_blocked', {
      tool: String(msg.tool || ''), requestId: String(msg.id || ''),
    });
    sendResponse({
      ok: false,
      kind: 'cdp_only',
      error: 'tool execution requires an active CDP generation cycle',
    });
    return true;
  }

  if (_vigiliaTipo === 'VIGILIA_ENTREGADO') {
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'AURORA_RELAY_REINJECT') {
    AuroraRelayReinjector.scan(msg.reason || 'message')
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_ENDPOINT_HEARTBEAT') {
    const snapshot = msg.snapshot && typeof msg.snapshot === 'object' ? msg.snapshot : null;
    if (!snapshot) {
      sendResponse({ ok: false, error: 'endpoint_identity_missing' });
      return false;
    }
    // Heartbeat is the first CDP identity signal for an embedded pane. Save its
    // conversation URL immediately instead of waiting for tool activity.
    void _vigiliaPersistCdpSessionUrl({
      ...(snapshot.context || {}),
      provider: snapshot.provider || snapshot.adapter || null,
      paneId: snapshot.context?.paneId || null,
    }, snapshot);
    AuroraEndpointRegistry.heartbeat(sender, snapshot, msg.phase || 'heartbeat')
      .then(endpoint => {
        sendResponse({ ok: true, endpoint });
        // El heartbeat sólo registra identidad y estado pasivo. No abre CDP:
        // la activación llega por VIGILIA_CDP_WATCH al observar un ciclo nuevo.
        void endpoint;

      })
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_ENDPOINT_RELEASE') {
    _vigiliaStopWatchForEndpoint(sender, msg.channelId || '', msg.reason || 'release');
    AuroraEndpointRegistry.release(sender, msg.reason || 'release', msg.channelId || null)
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_AI_TAB_CREATE') {
    const provider = String(msg.provider || '').trim().toLowerCase();
    const providerUrls = {
      chatgpt: 'https://chatgpt.com/',
      deepseek: 'https://chat.deepseek.com/',
      claude: 'https://claude.ai/new',
      gemini: 'https://gemini.google.com/app',
      grok: 'https://grok.com/',
      qwen: 'https://chat.qwen.ai/',
      perplexity: 'https://www.perplexity.ai/',
      kimi: 'https://kimi.com/',
      meta: 'https://www.meta.ai/',
    };
    let url = providerUrls[provider] || '';
    if (provider === 'custom') {
      try {
        const requested = new URL(String(msg.url || ''));
        if (/^https?:$/.test(requested.protocol)) url = requested.href;
      } catch (_) {}
    }
    if (!url) {
      sendResponse({ ok: false, error: 'unsupported_ai_tab_provider' });
      return false;
    }
    chrome.tabs.create({ url, active: false })
      .then(tab => {
        if (!Number.isInteger(tab?.id)) throw new Error('tab_create_missing_id');
        _auroraCreatedAiTabs.set(tab.id, { provider, createdAt: Date.now() });
        sendResponse({
          ok: true,
          provider,
          tab: {
            tabId: tab.id,
            windowId: tab.windowId,
            url: String(tab.pendingUrl || tab.url || url),
            title: String(tab.title || ''),
          },
        });
      })
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_ENDPOINT_LIST') {
    Promise.all([AuroraEndpointRegistry.list(), chrome.tabs.query({})])
      .then(([registered, tabs]) => {
        // El heartbeat aporta conversación/capacidades; chrome.tabs aporta la
        // existencia física autoritativa. Tras recargar la extensión un tab
        // abierto no vuelve a ejecutar su content script hasta navegar, pero
        // CDP sí puede controlarlo inmediatamente. Sintetizar ese endpoint
        // evita que el espejo desaparezca por un heartbeat viejo.
        const providerForUrl = value => {
          let url;
          try { url = new URL(String(value || '')); } catch (_) { return null; }
          const host = url.hostname.toLowerCase();
          if (host === 'chatgpt.com' || host.endsWith('.chatgpt.com')) return 'chatgpt';
          if (host === 'chat.deepseek.com') return 'deepseek';
          if (host === 'gemini.google.com') return 'gemini';
          // /code/* es Claude Code: DOM y adapter distintos (relay-claude-code.js).
          if (host === 'claude.ai' || host.endsWith('.claude.ai')) {
            return /^\/code(\/|$)/.test(url.pathname) ? 'claude-code' : 'claude';
          }
          if (host === 'grok.com' || host.endsWith('.grok.com')) return 'grok';
          if (host === 'kimi.com' || host.endsWith('.kimi.com')
            || host === 'kimi.ai' || host.endsWith('.kimi.ai')
            || host === 'kimi.moonshot.cn') return 'kimi';
          if (host === 'meta.ai' || host.endsWith('.meta.ai')) return 'meta';
          if (host === 'chat.qwen.ai') return 'qwen';
          if (host === 'perplexity.ai' || host.endsWith('.perplexity.ai')) return 'perplexity';
          return null;
        };
        const liveTabs = tabs.flatMap(tab => {
          const url = String(tab.url || tab.pendingUrl || '');
          const providerId = providerForUrl(url);
          if (!providerId || !Number.isInteger(tab.id)) return [];
          return [{
            endpointId: `tab:${tab.id}:live`, physicalKey: `${tab.id}:0`,
            windowId: tab.windowId, tabId: tab.id, frameId: 0,
            providerId, conversationKey: url, pageTitle: String(tab.title || ''),
            capabilities: { text: true, streaming: true },
            surface: 'tab', mode: 'top-level', composerReady: !tab.discarded,
            state: tab.discarded || tab.frozen ? 'frozen' : 'idle',
            discarded: !!tab.discarded, frozen: !!tab.frozen,
            createdByAurora: _auroraCreatedAiTabs.has(tab.id),
            lastHeartbeat: Date.now(), updatedAt: Date.now(), source: 'chrome.tabs',
          }];
        });
        // Para superficies top-level, chrome.tabs es la fuente autoritativa:
        // si una tab ya no existe físicamente, un heartbeat/registro viejo no
        // debe mantener una sesión fantasma en AI Chat. Los endpoints embebidos
        // sí siguen viniendo del registry porque no tienen una tab propia.
        const endpoints = [
          ...registered.filter(endpoint => endpoint.surface !== 'tab'),
          ...liveTabs,
        ];
        sendResponse({ ok: true, endpoints });
      })
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_CONTROL_SNAPSHOT') {
    _auroraControlSnapshot()
      .then(snapshot => sendResponse({ ok: true, snapshot }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_ADDONS_GET') {
    _ensureAddonStates()
      .then(states => sendResponse({ ok: true, states }))
      .catch(() => sendResponse({ ok: true, states: _addonStates || {} }));
    return true;
  }

  if (msg.type === 'AURORA_BROWSER_KEYS_SET') {
    _setBrowserKeysMode(msg.mode);
    sendResponse({ ok: true, mode: _browserKeysMode });
    return true;
  }

  if (msg.type === 'AURORA_USER_TAB_ACCESS_SET') {
    _setUserTabAccessMode(msg.mode);
    sendResponse({ ok: true, mode: _userTabAccessMode });
    return true;
  }

  if (msg.type === 'AURORA_ADDONS_SET') {
    _ensureAddonStates().then(previo => {
      _addonStates = (msg.states && typeof msg.states === 'object') ? msg.states : {};
      _addonStatesReady = Promise.resolve(_addonStates);
      return _broadcastAddons(previo || {});
    })
      .then(tabs => sendResponse({ ok: true, tabs }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_THEME_TOKENS' || msg.type === 'AURORA_THEME_CHANGED') {
    const tokens = _normalizeAuroraThemeTokens(msg.tokens);
    if (!tokens.accent) {
      sendResponse({ ok: false, error: 'aurora_theme_accent_invalid' });
      return false;
    }
    _auroraThemeTokens = tokens;
    void _saveAuroraThemeTokens(tokens).catch(() => {});
    // Refrescar sólo indicadores que ya están activos; el color no crea
    // watchers ni abre debugging en tabs que están idle.
    void _vigiliaRefreshThemeIndicators().catch(() => {});
    // Cubre pestañas standalone (participantes de Missions): las embebidas en
    // el sidepanel las cubre aurora-bridge.js reenviando por su propio Map de
    // iframes, que background.js no puede ver.
    chrome.tabs.query({ url: _ADDON_TAB_URLS }).then(tabs => {
      for (const tab of tabs) {
        if (!tab?.id) continue;
        chrome.tabs.sendMessage(tab.id, {
          type: msg.type === 'AURORA_THEME_CHANGED' ? 'AURORA_THEME_CHANGED' : 'AURORA_THEME_TOKENS',
          tokens, triggerId: msg.triggerId || null, previousAccent: msg.previousAccent || null,
        }).catch(() => {});
      }
      sendResponse({ ok: true, tabs: tabs.length });
    }).catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_CONTROL_SET_IDENTITY') {
    const context = msg.__auroraContext && typeof msg.__auroraContext === 'object'
      ? msg.__auroraContext : {};
    const endpointId = String(msg.endpointId || '').trim();
    if (!endpointId) {
      sendResponse({ ok: false, error: 'missing_endpoint_id' });
      return false;
    }
    _auroraControlWriteAuthorization(context)
      .then(async authorization => {
        if (!authorization.ok) return { ok: false, error: authorization.error };
        const endpoint = await AuroraEndpointRegistry.resolve({ endpointId, requireComposer: false });
        const saved = await AuroraControlIdentities.set(endpoint, {
          label: msg.label,
          role: msg.role,
        });
        return {
          ok: true,
          identity: AuroraControlIdentities.resolve(endpoint, { [saved.key]: saved }),
        };
      })
      .then(sendResponse)
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_CONTROL_MISSIONS_LIST') {
    AuroraControlMissions.load()
      .then(missions => sendResponse({ ok: true, missions }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_CONTROL_MISSION_CREATE'
      || msg.type === 'AURORA_CONTROL_MISSION_UPDATE'
      || msg.type === 'AURORA_CONTROL_MISSION_DELETE'
      || msg.type === 'AURORA_CONTROL_MISSION_STEP_ADD'
      || msg.type === 'AURORA_CONTROL_MISSION_STEP_UPDATE'
      || msg.type === 'AURORA_CONTROL_MISSION_STEP_DELETE') {
    const context = msg.__auroraContext && typeof msg.__auroraContext === 'object'
      ? msg.__auroraContext : {};
    _auroraControlWriteAuthorization(context)
      .then(async authorization => {
        if (!authorization.ok) return { ok: false, error: authorization.error };
        if (msg.type === 'AURORA_CONTROL_MISSION_CREATE') {
          const mission = await AuroraControlMissions.create(msg.mission || {});
          return { ok: true, mission };
        }
        if (msg.type === 'AURORA_CONTROL_MISSION_UPDATE') {
          const mission = await AuroraControlMissions.update(msg.id, msg.patch || {});
          const lease = await AuroraLyriaOrchestrator.status(mission.id);
          if (lease.active && !(mission.participants || []).includes(lease.writerKey)) {
            await AuroraLyriaOrchestrator.clearMission(mission.id);
          }
          return { ok: true, mission };
        }
        if (msg.type === 'AURORA_CONTROL_MISSION_STEP_ADD') {
          const step = await AuroraControlMissions.addStep(msg.missionId, msg.step || {});
          return { ok: true, step };
        }
        if (msg.type === 'AURORA_CONTROL_MISSION_STEP_UPDATE') {
          const step = await AuroraControlMissions.updateStep(msg.missionId, msg.stepId, msg.patch || {});
          return { ok: true, step };
        }
        if (msg.type === 'AURORA_CONTROL_MISSION_STEP_DELETE') {
          const removed = await AuroraControlMissions.removeStep(msg.missionId, msg.stepId);
          return { ok: true, removed };
        }
        const removed = await AuroraControlMissions.remove(msg.id);
        if (removed) await AuroraLyriaOrchestrator.clearMission(msg.id);
        return { ok: true, removed };
      })
      .then(sendResponse)
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_LYRIA_STATUS') {
    AuroraLyriaOrchestrator.status(msg.missionId || '')
      .then(orchestrator => sendResponse({ ok: true, orchestrator }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_LYRIA_ACQUIRE_WRITER'
      || msg.type === 'AURORA_LYRIA_RELEASE_WRITER'
      || msg.type === 'AURORA_LYRIA_HANDOFF_WRITER') {
    const context = msg.__auroraContext && typeof msg.__auroraContext === 'object'
      ? msg.__auroraContext : {};
    _auroraControlWriteAuthorization(context)
      .then(async authorization => {
        if (!authorization.ok) return { ok: false, error: authorization.error };
        if (msg.type === 'AURORA_LYRIA_ACQUIRE_WRITER') {
          const lease = await AuroraLyriaOrchestrator.acquire(
            msg.missionId, msg.participantKey, {
              ttlMs: msg.ttlMs,
              expectedToken: msg.expectedToken,
              expectedGeneration: msg.expectedGeneration,
            },
          );
          return { ok: true, lease };
        }
        if (msg.type === 'AURORA_LYRIA_RELEASE_WRITER') {
          const released = await AuroraLyriaOrchestrator.release(
            msg.missionId,
            msg.participantKey || '',
            { expectedToken: msg.expectedToken, expectedGeneration: msg.expectedGeneration },
          );
          return { ok: true, ...released };
        }
        const lease = await AuroraLyriaOrchestrator.handoff(
          msg.missionId, msg.fromKey, msg.toKey, {
            ttlMs: msg.ttlMs,
            expectedToken: msg.expectedToken,
            expectedGeneration: msg.expectedGeneration,
          },
        );
        return { ok: true, lease };
      })
      .then(sendResponse)
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_LYRIA_RUN_NEXT_STEP') {
    const context = msg.__auroraContext && typeof msg.__auroraContext === 'object'
      ? msg.__auroraContext : {};
    _auroraControlWriteAuthorization(context)
      .then(async authorization => {
        if (!authorization.ok) return { ok: false, error: authorization.error };
        const result = await AuroraLyriaAutoCycle.runNext(msg.missionId, {
          stepId: msg.stepId,
          timeoutMs: msg.timeoutMs,
          pollMs: msg.pollMs,
          settleMs: msg.settleMs,
        });
        return { ok: true, result };
      })
      .then(sendResponse)
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_ENDPOINT_RESOLVE') {
    AuroraEndpointRegistry.resolve(msg.target || msg.endpointId)
      .then(endpoint => sendResponse({ ok: true, endpoint }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }








  

  if (msg.type === 'AIHUB_PROTOCOL_RUN') {
    chrome.runtime.sendMessage(Object.assign({}, msg.payload || {}, {
      type: 'PROTOCOL_RUN',
      via:  'runtime',
      tabId: sender?.tab?.id || null,
      frameId: sender?.frameId ?? null
    })).catch(() => {});
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'AIHUB_DELIVER_RESULT_TO_TAB') {
    const tabId = Number(msg.tabId);
    const frameId = msg.frameId === null || msg.frameId === undefined ? undefined : Number(msg.frameId);
    if (!tabId || !msg.text) {
      sendResponse({ ok: false, error: 'missing_tabId_or_text' });
      return true;
    }
    const options = frameId === undefined ? undefined : { frameId };
    chrome.tabs.sendMessage(tabId, {
      type: 'AIHUB_DELIVER_RESULT',
      text: msg.text,
      requestId: msg.requestId,
    }, options, (res) => {
      const err = chrome.runtime.lastError;
      if (err) sendResponse({ ok: false, error: err.message });
      else sendResponse(res || { ok: true });
    });
    return true;
  }


  if (msg.type === 'FETCH_URL') {
    fetch(msg.url, { signal: AbortSignal.timeout(12000) })
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then(text => {
        const clean = text
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<style[\s\S]*?<\/style>/gi,   '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 15000);
        sendResponse({ success: true, data: clean });
      })
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (msg.type === 'PROXY_FETCH') {
    const url = AURORA + msg.path;
    const opts = {
      method: msg.method || 'POST',
      headers: { 'Content-Type': 'application/json' },
    };
    if (msg.body) opts.body = JSON.stringify(msg.body);
    fetch(url, opts)
      .then(r => r.json())
      .then(d => sendResponse({ ok: true, data: d }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'HOME_BROWSER_SNAPSHOT') {
    (async () => {
      try {
        const errors = {};
        const capabilities = {};
        const windowId = await _homeBrowserWindowId(msg, sender);
        const tabQuery = Number.isInteger(windowId) ? { windowId } : {};
        // Estas APIs no tienen soporte idéntico en todos los navegadores
        // Chromium. Una API opcional ausente nunca debe borrar el resultado
        // de tabs/bookmarks que sí pudo leerse.
        const [tabs, bookmarkTree, topSites, recentlyClosed] = await Promise.all([
          _homeOptionalBrowserData('tabs', () => chrome.tabs.query(tabQuery), [], errors, capabilities),
          _homeOptionalBrowserData('bookmarks', () => chrome.bookmarks?.getTree?.() || Promise.reject(new Error('API bookmarks no disponible')), [], errors, capabilities),
          _homeOptionalBrowserData('topSites', () => chrome.topSites?.get?.() || Promise.reject(new Error('API topSites no disponible')), [], errors, capabilities),
          _homeOptionalBrowserData('sessions', () => chrome.sessions?.getRecentlyClosed?.({ maxResults: 10 }) || Promise.reject(new Error('API sessions no disponible')), [], errors, capabilities),
        ]);
        const ownId = sender?.tab?.id;
        sendResponse({
          success: true,
          browserInstanceId: msg.__auroraContext?.browserInstanceId || null,
          windowId,
          capabilities: { ...capabilities, search: Boolean(chrome.search?.query) },
          errors,
          tabs: tabs
            .filter(tab => tab.id !== ownId && (/^https?:/i.test(tab.url || '') || (Number.isInteger(tab.splitViewId) && tab.splitViewId >= 0)))
            .map(tab => ({ id: tab.id, windowId: tab.windowId, title: tab.title || tab.url, url: tab.url, active: tab.active, favIconUrl: tab.favIconUrl || '', splitViewId: Number.isInteger(tab.splitViewId) ? tab.splitViewId : -1 })),
          // El orden real de la barra de bookmarks (no "recientes primero"): se
          // arma desde chrome.bookmarks.getTree(), que respeta el orden en que
          // el usuario los tiene organizados, carpetas incluidas.
          bookmarks: _homeBookmarkBar(bookmarkTree),
          topSites: topSites
            .filter(item => item.url && /^https?:/i.test(item.url))
            .slice(0, 12)
            .map(item => ({ title: item.title || item.url, url: item.url, favIconUrl: _homeFaviconUrl(item.url) })),
          recentlyClosed: recentlyClosed.map(entry => {
            const tab = entry.tab || entry.window?.tabs?.[0];
            return tab ? { sessionId: entry.tab?.sessionId || entry.window?.sessionId, title: tab.title || tab.url, url: tab.url } : null;
          }).filter(Boolean),
        });
      } catch (error) {
        sendResponse({ success: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }

  if (msg.type === 'HOME_PROFILE_ACTIVATE') {
    (async () => {
      try {
        const profile = msg.profile && typeof msg.profile === 'object' ? msg.profile : {};
        const requested = Array.isArray(profile.tabs) ? profile.tabs : [];
        if (requested.length > 80) throw new Error('El perfil supera el máximo de 80 pestañas');
        const profileId = Number(profile.id);
        if (!Number.isInteger(profileId) || profileId < 1) throw new Error('El perfil no tiene una identidad válida');
        const profileName = String(profile.name || `Perfil ${profileId}`).trim().slice(0, 80);
        const workspaceTitle = `Aurora · ${profileName} · ${profileId}`;
        const browserId = String(msg.__auroraContext?.browserInstanceId || await getBrowserInstanceId());
        const workspaceKey = `${browserId}:${profileId}`;
        const WORKSPACE_STORE = 'aurora:home_profile_workspaces_v1';
        const canonical = value => {
          try {
            const parsed = new URL(String(value || '').trim());
            if (!['http:', 'https:'].includes(parsed.protocol)) return '';
            parsed.hash = '';
            return parsed.href;
          } catch (_) { return ''; }
        };
        const desired = requested.map(item => ({ ...item, url: canonical(item?.url) })).filter(item => item.url);
        if (!desired.length) throw new Error('El perfil no contiene pestañas web que abrir');
        const supportsGroups = Boolean(chrome.tabGroups && chrome.tabs?.group);
        const colors = { '#8b5cf6': 'purple', '#22d3ee': 'cyan', '#f59e0b': 'orange', '#10b981': 'green', '#f43f5e': 'pink' };
        const groupColor = colors[String(profile.color || '').toLowerCase()] || 'blue';
        const stored = (await chrome.storage.local.get([WORKSPACE_STORE]))?.[WORKSPACE_STORE] || {};
        let workspaceWindowId = null;
        let groupId = null;
        let reused = false;

        // Un perfil representa SU propio workspace, no un conjunto de URLs
        // que se derrama dentro de la ventana que el usuario está usando. Se
        // redescubre por el grupo visible (sobrevive recargas) y se cae al
        // registro local si el navegador no implementa Tab Groups.
        if (supportsGroups) {
          try {
            const group = (await chrome.tabGroups.query({ title: workspaceTitle }))?.[0];
            if (group) { groupId = group.id; workspaceWindowId = group.windowId; reused = true; }
          } catch (_) {}
        }
        if (!Number.isInteger(workspaceWindowId)) {
          const remembered = stored[workspaceKey];
          if (Number.isInteger(remembered?.windowId)) {
            try {
              await chrome.windows.get(remembered.windowId, { populate: false });
              workspaceWindowId = remembered.windowId;
              groupId = Number.isInteger(remembered.groupId) ? remembered.groupId : null;
              reused = true;
            } catch (_) {}
          }
        }

        const created = [];
        let workspaceTabs = [];
        if (!Number.isInteger(workspaceWindowId)) {
          const window = await chrome.windows.create({ url: desired[0].url, focused: true });
          workspaceWindowId = window.id;
          workspaceTabs = Array.isArray(window.tabs) ? window.tabs : await chrome.tabs.query({ windowId: workspaceWindowId });
          const first = workspaceTabs[0];
          if (first?.id != null) created.push({ tabId: first.id, url: desired[0].url });
        } else {
          workspaceTabs = groupId != null && supportsGroups
            ? await chrome.tabs.query({ groupId }).catch(() => [])
            : await chrome.tabs.query({ windowId: workspaceWindowId });
        }
        const existing = new Map();
        for (const tab of workspaceTabs) {
          const key = canonical(tab.url);
          if (key && !existing.has(key)) existing.set(key, tab);
        }
        const matched = [];
        for (const item of desired) {
          const url = item.url;
          let tab = existing.get(url);
          if (!tab) {
            tab = await chrome.tabs.create({
              url,
              active: false,
              windowId: workspaceWindowId,
            });
            const key = canonical(tab?.url || url);
            if (key) existing.set(key, tab);
            created.push({ tabId: tab?.id ?? null, url });
          }
          if (tab?.id != null) matched.push({ tabId: tab.id, url });
        }
        if (supportsGroups) {
          const tabIds = matched.map(item => item.tabId).filter(Number.isInteger);
          if (tabIds.length) {
            try {
              groupId = await chrome.tabs.group(groupId != null ? { tabIds, groupId } : { tabIds });
              await chrome.tabGroups.update(groupId, { title: workspaceTitle, color: groupColor, collapsed: false });
            } catch (_) { groupId = null; }
          }
        }
        const activeUrl = canonical(profile.activeUrl);
        const target = (activeUrl && existing.get(activeUrl)) || (matched[0] && existing.get(matched[0].url));
        let focusedTabId = null;
        if (target?.id != null) {
          // Activar es una acción explícita del usuario: abrir el workspace y
          // seleccionar su pestaña guardada es justo el efecto esperado.
          await chrome.tabs.update(target.id, { active: true });
          focusedTabId = target.id;
        }
        await chrome.windows.update(workspaceWindowId, { focused: true });
        stored[workspaceKey] = { windowId: workspaceWindowId, groupId, title: workspaceTitle, updatedAt: Date.now() };
        await chrome.storage.local.set({ [WORKSPACE_STORE]: stored });
        const splitGroups = Array.isArray(profile.splitGroups) ? profile.splitGroups : [];
        sendResponse({
          success: true,
          created,
          matched,
          focusedTabId,
          workspace: { windowId: workspaceWindowId, groupId, title: workspaceTitle, reused },
          splitGroupsRequested: splitGroups.length,
          splitViewPending: splitGroups.length > 0,
          targetBrowserInstanceId: browserId,
          profileBrowserInstanceId: profile.browserInstanceId || null,
          targetMismatch: Boolean(profile.browserInstanceId && msg.__auroraContext?.browserInstanceId
            && profile.browserInstanceId !== msg.__auroraContext.browserInstanceId),
        });
      } catch (error) {
        sendResponse({ success: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }

  if (msg.type === 'HOME_WEB_SEARCH') {
    (async () => {
      try {
        const text = String(msg.query || '').trim();
        if (!text) throw new Error('Búsqueda vacía');
        const windowId = await _homeBrowserWindowId(msg, sender);
        const wantsCurrent = msg.disposition === 'current';
        if (chrome.search?.query) {
          // Chromium rechaza combinar `disposition` con `tabId`. Para la
          // pestaña actual se pasa únicamente tabId; para una nueva, sólo
          // disposition.
          const queryInfo = { text, ...(wantsCurrent ? {} : { disposition: 'NEW_TAB' }) };
          if (wantsCurrent) {
            const active = await chrome.tabs.query(Number.isInteger(windowId)
              ? { active: true, windowId } : { active: true, lastFocusedWindow: true });
            if (Number.isInteger(active?.[0]?.id)) queryInfo.tabId = active[0].id;
            else queryInfo.disposition = 'CURRENT_TAB';
          }
          try {
            // Algunos forks Chromium fuera de Brave exponen chrome.search
            // pero la promesa nunca resuelve ni rechaza cuando se llama desde
            // una superficie embebida. Sin este timeout, ese cuelgue se
            // propaga hasta el timeout de 4500ms del cliente y la búsqueda
            // parece "no hacer nada" en vez de caer al fallback de abajo.
            await Promise.race([
              chrome.search.query(queryInfo),
              new Promise((_, reject) => setTimeout(() => reject(new Error('chrome.search.query timeout')), 800)),
            ]);
            sendResponse({ success: true, engine: 'browser-default' });
            return;
          } catch (_) {
            // Rechazo explícito o timeout interno: continúa con URL de fallback.
          }
        }
        // Compatibilidad para Chromium antiguos: sólo se usa si el navegador
        // no expone chrome.search. El camino normal respeta su motor elegido.
        const fallbackUrl = `https://www.google.com/search?q=${encodeURIComponent(text)}`;
        if (wantsCurrent && Number.isInteger(sender?.tab?.id)) {
          await chrome.tabs.update(sender.tab.id, { url: fallbackUrl });
        } else {
          await chrome.tabs.create({ url: fallbackUrl, active: true, windowId: Number.isInteger(windowId) ? windowId : undefined });
        }
        sendResponse({ success: true, engine: 'fallback', url: fallbackUrl });
      } catch (error) {
        sendResponse({ success: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }

  if (msg.type === 'HOME_URL_SUGGEST') {
    (async () => {
      try {
        const q = String(msg.query || '').trim().toLowerCase();
        if (!q || /\s/.test(q)) { sendResponse({ success: true, suggestion: '' }); return; }
        const [historyItems, topSites] = await Promise.all([
          chrome.history.search({ text: q, maxResults: 50, startTime: 0 }),
          chrome.topSites.get().catch(() => []),
        ]);
        // Mismo criterio que el omnibox real: completar por hostname (sin
        // www), no por substring en cualquier parte de la URL/título -- así
        // "goo" completa a "google.com" y no a un resultado random que
        // contenga "goo" en el path.
        let best = null;
        const consider = (url, score, lastVisitTime = 0) => {
          let host;
          try { host = new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch (_) { return; }
          if (!host.startsWith(q)) return;
          if (!best || score > best.score || (score === best.score && lastVisitTime > best.lastVisitTime)) {
            best = { host, score, lastVisitTime };
          }
        };
        for (const item of historyItems) consider(item.url, (item.visitCount || 0) * 2 + (item.typedCount || 0) * 5, item.lastVisitTime || 0);
        for (const item of topSites) consider(item.url, 1000);
        sendResponse({ success: true, suggestion: best?.host || '' });
      } catch (error) {
        sendResponse({ success: false, error: error?.message || String(error), suggestion: '' });
      }
    })();
    return true;
  }

  if (msg.type === 'HOME_OPEN_MODULE_TAB') {
    (async () => {
      try {
        const moduleId = String(msg.moduleId || '').trim();
        if (!/^[a-z][a-z0-9-]{0,63}$/.test(moduleId)) throw new Error('moduleId inválido');
        const instanceId = String(msg.instanceId || '').trim();
        const target = new URL(chrome.runtime.getURL('newtab.html'));
        target.searchParams.set('tab', 'inicio');
        target.searchParams.set('homeMode', moduleId);
        if (instanceId) target.searchParams.set('homeInstance', instanceId);
        const tab = await chrome.tabs.create({
          url: target.href,
          active: msg.active !== false,
          windowId: Number.isInteger(msg.__auroraContext?.windowId) ? msg.__auroraContext.windowId : undefined,
        });
        sendResponse({ success: true, tabId: tab.id, url: target.href });
      } catch (error) {
        sendResponse({ success: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }

  if (msg.type === 'HOME_OPEN_URL') {
    (async () => {
      try {
        const raw = String(msg.url || '').trim();
        // Accesos/atajos guardados o tipeados sin esquema ("google.com") --
        // new URL() exige uno y tira, dejando el pedido como "rechazado" sin
        // motivo real. Asumir https si no viene ninguno, igual que hace la
        // barra de búsqueda con directNavigationResult.
        const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
        const parsed = new URL(withScheme);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Sólo se permiten URLs http(s)');
        if (msg.disposition === 'current' && sender?.tab?.id) {
          await chrome.tabs.update(sender.tab.id, { url: parsed.href });
        } else {
          await chrome.tabs.create({ url: parsed.href, active: true, windowId: msg.__auroraContext?.windowId });
        }
        sendResponse({ success: true, url: parsed.href });
      } catch (error) {
        sendResponse({ success: false, error: error?.message || String(error) });
      }
    })();
    return true;
  }

  if (msg.type === 'HOME_FOCUS_TAB') {
    (async () => {
      try {
        const tabId = Number(msg.tabId);
        if (!Number.isInteger(tabId)) throw new Error('tabId inválido');
        // Sólo cambia la pestaña activa DENTRO de esa ventana de Chrome — eso
        // es lo que pidió el click ("andá a esa sesión"). NO se llama a
        // chrome.windows.update({focused:true}): eso saca la ventana entera
        // por encima de cualquier otra app (editor, terminal, etc.), y nadie
        // pidió eso con un click pensado sólo para navegar dentro de Aurora.
        await chrome.tabs.update(tabId, { active: true });
        sendResponse({ success: true });
      } catch (error) { sendResponse({ success: false, error: error?.message || String(error) }); }
    })();
    return true;
  }

  if (msg.type === 'HOME_NEW_TAB') {
    chrome.tabs.create({ url: 'chrome://newtab/', active: true, windowId: msg.__auroraContext?.windowId })
      .then(tab => sendResponse({ success: true, tabId: tab?.id }))
      .catch(error => sendResponse({ success: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'HOME_UNSPLIT_VIEW') {
    (async () => {
      try {
        const tabId = Number(msg.tabId);
        if (!Number.isInteger(tabId)) throw new Error('tabId inválido');
        const tab = await chrome.tabs.get(tabId);
        if (!Number.isInteger(tab.splitViewId) || tab.splitViewId < 0) {
          sendResponse({ success: true, message: 'La pestaña ya no está en Split View.' });
          return;
        }
        sendResponse({ success: false, error: 'Brave no expone todavía una API para separar Split View desde una extensión. Usa “Unsplit tabs” en el menú contextual.' });
      } catch (error) { sendResponse({ success: false, error: error?.message || String(error) }); }
    })();
    return true;
  }

  if (msg.type === 'HOME_SPLIT_VIEW') {
    (async () => {
      try {
        const sourceId = Number(msg.sourceId);
        const mode = String(msg.mode || '');
        const targetId = Number(msg.targetId);
        if (!Number.isInteger(sourceId) || !['new', 'existing'].includes(mode)) throw new Error('Selección de Split View inválida');
        const source = await chrome.tabs.get(sourceId);
        if (mode === 'existing') {
          if (!Number.isInteger(targetId)) throw new Error('Selecciona una pestaña existente');
          const target = await chrome.tabs.get(targetId);
          if (target.windowId !== source.windowId) throw new Error('Las pestañas deben pertenecer a la misma ventana');
          // Chrome/Brave no exponen una API tabs para asignar splitViewId.
          // Aurora deja preparada la selección, pero no finge haberla unido.
          sendResponse({ success: false, error: 'Brave aún no expone una API para unir dos pestañas existentes en Split View. Usa el menú contextual del navegador.' });
          return;
        }
        await chrome.tabs.update(sourceId, { active: true });
        sendResponse({ success: true, message: 'Pestaña activa. Pulsa Ctrl+Alt+Shift+T para crear Split View con una pestaña nueva.' });
      } catch (error) { sendResponse({ success: false, error: error?.message || String(error) }); }
    })();
    return true;
  }

  if (msg.type === 'HOME_CLOSE_TAB') {
    (async () => {
      try {
        const tabId = Number(msg.tabId);
        if (!Number.isInteger(tabId) || tabId === sender?.tab?.id) throw new Error('tabId inválido');
        await chrome.tabs.remove(tabId);
        sendResponse({ success: true });
      } catch (error) { sendResponse({ success: false, error: error?.message || String(error) }); }
    })();
    return true;
  }

  if (msg.type === 'HOME_DUPLICATE_TAB') {
    (async () => {
      try {
        const tabId = Number(msg.tabId);
        if (!Number.isInteger(tabId)) throw new Error('tabId inválido');
        const tab = await chrome.tabs.duplicate(tabId);
        sendResponse({ success: true, tabId: tab?.id });
      } catch (error) { sendResponse({ success: false, error: error?.message || String(error) }); }
    })();
    return true;
  }

  if (msg.type === 'HOME_ADD_BOOKMARK') {
    (async () => {
      try {
        const raw = String(msg.url || '').trim();
        if (!raw) throw new Error('url vacía');
        const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
        const parsed = new URL(withScheme);
        const bookmark = await chrome.bookmarks.create({ title: String(msg.title || parsed.href), url: parsed.href });
        sendResponse({ success: true, bookmark: { id: bookmark.id, title: bookmark.title, url: bookmark.url } });
      } catch (error) { sendResponse({ success: false, error: error?.message || String(error) }); }
    })();
    return true;
  }

  if (msg.type === 'HOME_REMOVE_BOOKMARK') {
    (async () => {
      try {
        const id = String(msg.id || '').trim();
        if (!id) throw new Error('id inválido');
        await chrome.bookmarks.remove(id);
        sendResponse({ success: true });
      } catch (error) { sendResponse({ success: false, error: error?.message || String(error) }); }
    })();
    return true;
  }

  if (msg.type === 'HOME_RESTORE_SESSION') {
    chrome.sessions.restore(String(msg.sessionId || ''))
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'HOME_CREATE_BOOKMARK') {
    (async () => {
      try {
        const parsed = new URL(String(msg.url || ''));
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Sólo se permiten URLs http(s)');
        const item = await chrome.bookmarks.create({ title: String(msg.title || parsed.hostname).slice(0, 160), url: parsed.href });
        sendResponse({ success: true, bookmark: item });
      } catch (error) { sendResponse({ success: false, error: error?.message || String(error) }); }
    })();
    return true;
  }

  if (msg.type === 'LIST_TABS') {
    chrome.tabs.query({}, tabs => {
      sendResponse({
        success: true,
        tabs: tabs.map(t => ({ id: t.id, title: t.title || '', url: t.url || '', active: t.active }))
      });
    });
    return true;
  }

  if (msg.type === 'GET_ACTIVE_TAB') {
    getActiveUserTab(msg)
      .then(tab => tab
        ? sendResponse({ success: true, tab: { id: tab.id, windowId: tab.windowId, url: tab.url, title: tab.title } })
        : sendResponse({ success: false, error: 'No hay pestaña activa' }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (msg.type === 'CAPTURE_ACTIVE_TAB') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No se encontró pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            function cleanText(el) {
              if (!el) return '';
              const clone = el.cloneNode(true);
              clone.querySelectorAll('nav, header, footer, aside, script, style, noscript, [role="navigation"], [role="banner"]').forEach(n => n.remove());
              return (clone.innerText || clone.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
            }
            const selectors = [
              '[data-message-author-role]', '.message-content', '.font-claude-message',
              '.prose', 'article', '[role="main"]', 'main', 'body'
            ];
            const getText = () => {
              for (const sel of selectors) {
                const el = document.querySelector(sel);
                const t = cleanText(el);
                if (t.length > 200) return t;
              }
              return cleanText(document.body);
            };
            const text = getText();
            if (location.hostname.includes('youtube.com')) {
              const segmentCount = document.querySelectorAll('ytd-transcript-segment-renderer').length;
              const timestampCount = (text.match(/\b\d{1,2}:\d{2}\b/g) || []).length;
              const transcriptOpen = /(^|\n)\s*Transcripci[oó]n\s*(\n|$)/i.test(text)
                || !!document.querySelector('[aria-label*="Cerrar transcripci"], [aria-label*="Cerrar transcripción"]');
              if (transcriptOpen && segmentCount === 0 && timestampCount < 3) {
                return [
                  '⚠ Diagnóstico YouTube: el panel de transcripción parece abierto, pero NO hay segmentos/timestamps legibles todavía. No trates esto como transcripción extraída; espera, haz scroll/click dentro del panel, cambia de video o reporta bloqueo.',
                  '',
                  text
                ].join('\n');
              }
              if (segmentCount > 0) {
                return [
                  `✓ Diagnóstico YouTube: ${segmentCount} segmentos de transcripción detectados.`,
                  '',
                  text
                ].join('\n');
              }
            }
            return text;
          }
        });
        const text = result[0].result;
        const tabInfo = { id: tab.id, windowId: tab.windowId, title: tab.title, url: tab.url };
        await _ensureToken();
        fetch(AURORA + '/ext/capture', {
          method: 'POST',
          headers: _hdrs(),
          body: JSON.stringify({ tipo: 'page', content: text, tab: tabInfo, ts: Date.now() }),
        }).catch(() => {});
        sendResponse({ success: true, data: text, tab: tabInfo });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'EXTRACT_PRODUCTS_ACTIVE_TAB') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No se encontró pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            const text = el => (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
            const href = el => {
              const raw = el?.href || el?.getAttribute?.('href') || '';
              if (!raw) return '';
              try { return new URL(raw, location.href).href; } catch { return raw; }
            };
            const priceOf = root => {
              const whole = root.querySelector('.a-price .a-price-whole, [class*="price-whole"]');
              const frac  = root.querySelector('.a-price .a-price-fraction, [class*="price-fraction"]');
              const offscreen = root.querySelector('.a-price .a-offscreen, [class*="price"] .a-offscreen');
              if (offscreen) return text(offscreen);
              if (whole) return `$${text(whole).replace(/[^\d.,]/g, '')}${frac ? '.' + text(frac).replace(/[^\d]/g, '') : ''}`;
              const raw = text(root).match(/\$\s?\d+(?:[.,]\d{2})?/);
              return raw ? raw[0].replace(/\s+/g, '') : '';
            };
            const ratingOf = root => {
              const aria = root.querySelector('[aria-label*="out of"], [aria-label*="estrellas"], [aria-label*="stars"]')?.getAttribute('aria-label');
              if (aria) return aria;
              const txt = text(root).match(/\d(?:\.\d)?\s*out of\s*5/i);
              return txt ? txt[0] : '';
            };
            const selectors = [
              '[data-component-type="s-search-result"]',
              '[data-testid*="product"]',
              '[class*="product"]',
              'article',
            ];
            let cards = [];
            for (const selector of selectors) {
              cards = [...document.querySelectorAll(selector)].filter(el => text(el).length > 40);
              if (cards.length) break;
            }
            const products = cards.slice(0, 25).map((card, index) => {
              const titleEl = card.querySelector('h2 a span, h2 span, [data-cy="title-recipe"] span, a[title], a');
              const linkEl  = card.querySelector('h2 a, a[href]');
              const name    = text(titleEl) || titleEl?.getAttribute?.('title') || '';
              return {
                index: index + 1,
                name,
                price: priceOf(card),
                rating: ratingOf(card),
                url: href(linkEl),
              };
            }).filter(p => p.name || p.price);
            return {
              title: document.title,
              url: location.href,
              count: products.length,
              products,
            };
          }
        });
        sendResponse({ success: true, data: result[0].result, tab: { title: tab.title, url: tab.url } });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'LAB_YOUTUBE_TRANSCRIPT_HUMAN') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No se encontró pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async (opts = {}) => {
            const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
            const norm = value => String(value || '').replace(/\s+/g, ' ').trim();
            const isVisible = el => {
              if (!el) return false;
              const r = el.getBoundingClientRect();
              const style = getComputedStyle(el);
              return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 &&
                r.top < innerHeight && r.left < innerWidth &&
                style.visibility !== 'hidden' && style.display !== 'none';
            };
            const labelOf = el => norm(`${el?.textContent || ''} ${el?.getAttribute?.('aria-label') || ''} ${el?.getAttribute?.('title') || ''}`);
            const clickHuman = async (el, label) => {
              if (!el) return false;
              el.scrollIntoView({ block: 'center', inline: 'center' });
              await wait(180);
              const r = el.getBoundingClientRect();
              const x = Math.max(1, Math.min(innerWidth - 1, r.left + r.width / 2));
              const y = Math.max(1, Math.min(innerHeight - 1, r.top + r.height / 2));
              for (const type of ['pointerover', 'mouseover', 'pointermove', 'mousemove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
                const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
                el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
              }
              steps.push(`${label}: click (${Math.round(x)},${Math.round(y)})`);
              await wait(700);
              return true;
            };
            const collectSegments = () => {
              const nodes = [...document.querySelectorAll('ytd-transcript-segment-renderer')];
              return nodes.map((el, index) => ({
                index: index + 1,
                time: norm(el.querySelector('.segment-timestamp, .segment-start-offset')?.textContent),
                text: norm(el.querySelector('.segment-text')?.textContent || el.textContent.replace(/^\s*\d+:\d+\s*/, ''))
              })).filter(s => s.text && s.text !== s.time);
            };
            const findTranscriptButton = () => [...document.querySelectorAll('button,tp-yt-paper-button,[role="button"]')]
              .find(el => /mostrar transcripci[oó]n|show transcript/i.test(labelOf(el)) && isVisible(el));
            const findInfoTab = () => [...document.querySelectorAll('a,button,[role="button"]')]
              .find(el => /^(info|informaci[oó]n)$/i.test(norm(el.textContent || el.getAttribute?.('aria-label'))) && isVisible(el));
            const findTranscriptPanelScroller = () => [...document.querySelectorAll('*')]
              .filter(el => el.scrollHeight > el.clientHeight + 40)
              .find(el => /mostrar transcripci[oó]n|show transcript|transcripci[oó]n/i.test(el.innerText || '') && el.getBoundingClientRect().right > innerWidth * 0.35);

            const steps = [];
            const startedAt = Date.now();
            if (!/youtube\.com\/watch/.test(location.href)) {
              return { ok: false, error: 'La pestaña activa no es un video de YouTube.', url: location.href, title: document.title, steps };
            }

            let segments = collectSegments();
            if (segments.length) {
              return { ok: true, source: 'already-open', url: location.href, title: document.title, segments, segmentCount: segments.length, steps };
            }

            let button = findTranscriptButton();
            if (!button) {
              const info = findInfoTab();
              if (info) await clickHuman(info, 'abrir Info');
              else steps.push('abrir Info: no se encontró tab visible');
            }

            for (let attempt = 0; attempt < 8; attempt++) {
              button = findTranscriptButton();
              if (button) break;

              const scroller = findTranscriptPanelScroller();
              if (scroller) {
                const before = scroller.scrollTop;
                scroller.scrollTop = Math.min(scroller.scrollHeight, scroller.scrollTop + Math.max(260, scroller.clientHeight * 0.65));
                steps.push(`scroll panel transcript (${Math.round(before)} → ${Math.round(scroller.scrollTop)})`);
              } else {
                const before = scrollY;
                scrollBy(0, Math.max(350, innerHeight * 0.55));
                steps.push(`scroll página (${Math.round(before)} → ${Math.round(scrollY)})`);
              }
              await wait(450);
            }

            button = findTranscriptButton();
            if (!button) {
              return { ok: false, error: 'No se encontró botón visible "Mostrar transcripción".', url: location.href, title: document.title, steps, bodyPreview: document.body.innerText.slice(0, 2500) };
            }

            await clickHuman(button, 'mostrar transcripción');

            for (let i = 0; i < 15; i++) {
              await wait(500);
              segments = collectSegments();
              if (segments.length) break;
            }

            const panel = [...document.querySelectorAll('ytd-engagement-panel-section-list-renderer')]
              .find(p => /transcripci[oó]n|transcript/i.test(p.innerText || '') && p.getAttribute('visibility')?.includes('EXPANDED'));
            return {
              ok: segments.length > 0,
              error: segments.length ? '' : 'Se abrió el panel, pero no aparecieron segmentos de transcripción.',
              url: location.href,
              title: document.title,
              source: 'human-dom',
              segmentCount: segments.length,
              segments: segments.slice(0, Math.max(1, Number(opts.maxSegments) || 120)),
              panelPreview: norm(panel?.innerText || '').slice(0, 4000),
              steps,
              elapsedMs: Date.now() - startedAt
            };
          },
          args: [msg.options || {}]
        });
        sendResponse({ success: true, data: result[0].result, tab: { title: tab.title, url: tab.url } });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'CAPTURE_FRAME') {
    getActiveUserTab(msg)
      .then(tab => tab ? captureVisibleUserTab(tab, { format: 'png' }) : Promise.reject(new Error('No hay pestaña activa')))
      .then(dataUrl => sendResponse({ success: true, dataUrl }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (msg.type === 'REINJECT_YT_CS') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab || !tab.url?.includes('youtube.com')) { sendResponse({ ok: false, error: 'no-youtube' }); return; }
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content-scripts/yt-captures.js'],
          world: 'ISOLATED',
        });
        sendResponse({ ok: true });
      } catch (err) { sendResponse({ ok: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'CHECK_YT_CS') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab || !tab.url?.includes('youtube.com')) { sendResponse({ alive: false }); return; }
        const result = await chrome.tabs.sendMessage(tab.id, { action: 'ping' });
        sendResponse({ alive: !!result?.alive });
      } catch (err) { sendResponse({ alive: false }); }
    })();
    return true;
  }

  if (msg.type === 'YOUTUBE_SEEK') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab || !tab.url?.includes('youtube.com/watch')) { sendResponse({ success: false, error: 'not-youtube' }); return; }
        const seconds = Math.max(0, Number(msg.seconds) || 0);
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (sec) => {
            const player = document.getElementById('movie_player');
            try {
              if (player && typeof player.seekTo === 'function') {
                player.seekTo(sec, true);
                return true;
              }
            } catch (_) {}
            const video = document.querySelector('video.html5-main-video, video');
            if (!video) return false;
            video.currentTime = sec;
            return true;
          },
          args: [seconds],
        });
        sendResponse({ success: !!result?.[0]?.result, seconds });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'CAPTURE_YOUTUBE') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No active tab' }); return; }
        if (!tab.url?.includes('youtube.com/watch')) { sendResponse({ success: false, error: 'not-youtube' }); return; }

        // 10s por intento (no 20s): el bridge externo (ext-bridge.js bgRequest)
        // que envuelve todo este pedido tiene su propio timeout — si este valor
        // se acerca o supera al de afuera, el de afuera se rinde ANTES de que
        // el reintento con reinyección de acá adentro llegue a terminar, y la UI
        // ve "no reacciona" aunque este código siga trabajando. Ver capturarYoutube
        // en ui/modules/captura/scripts/bridge.js, que le da a este pedido un
        // timeout externo más grande específicamente por esto.
        const sendWithTimeout = (t, m, ms = 10000) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Receiving end does not exist (timeout)')), ms);
          chrome.tabs.sendMessage(t, m, (r) => {
            clearTimeout(timer);
            const err = chrome.runtime.lastError;
            if (err) reject(new Error(err.message));
            else resolve(r);
          });
        });

        let result;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            result = await sendWithTimeout(tab.id, { action: 'extractData', type: msg.extractionType || 'withoutTimestamps' });
            if (result && (result.success || result.content)) break;
            throw new Error(result?.error || 'Content script no respondio');
          } catch (err) {
            if (attempt < 1 && err.message?.includes?.('Receiving end')) {
              try {
                await chrome.scripting.executeScript({
                  target: { tabId: tab.id },
                  files: ['content-scripts/yt-captures.js'],
                });
              } catch (_) {}
              await new Promise(r => setTimeout(r, 800));
              continue;
            }
            throw err;
          }
        }

        sendResponse(result || { success: false, error: 'Content script no respondio tras reintentos' });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'INSPECT_PAGE') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            const out = { url: location.href, title: document.title, forms: [], buttons: [] };
            document.querySelectorAll('form').forEach((form, fi) => {
              const fData = {
                selector: form.id ? `#${form.id}` : `form:nth-of-type(${fi + 1})`,
                fields: [], submit_buttons: []
              };
              form.querySelectorAll('input:not([type=hidden]),textarea,select').forEach(f => {
                let label = '';
                if (f.id) { const lbl = document.querySelector(`label[for="${f.id}"]`); if (lbl) label = lbl.textContent.trim(); }
                if (!label) label = f.placeholder || f.name || f.id || '';
                fData.fields.push({ type: f.type || f.tagName.toLowerCase(), name: f.name || '', id: f.id || '',
                  label: label.slice(0, 60), required: f.required, value: f.value || '',
                  selector: f.id ? `#${f.id}` : (f.name ? `[name="${f.name}"]` : '') });
              });
              form.querySelectorAll('[type=submit]').forEach(btn => {
                fData.submit_buttons.push({ text: btn.textContent.trim().slice(0, 40), selector: btn.id ? `#${btn.id}` : '[type=submit]' });
              });
              out.forms.push(fData);
            });
            document.querySelectorAll('button,[role=button]').forEach((btn, i) => {
              if (i >= 10) return;
              const text = btn.textContent.trim().slice(0, 40);
              if (text) out.buttons.push({ text, id: btn.id || '' });
            });
            return out;
          }
        });
        sendResponse({ success: true, data: result[0]?.result });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'SMART_FILL_FORM') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (formSel, data) => {
            const form = formSel ? document.querySelector(formSel) : document.querySelector('form');
            if (!form) return { ok: false, msg: 'No se encontró formulario' };
            const nativeSet = proto => Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            const inputSet    = nativeSet(window.HTMLInputElement.prototype);
            const textareaSet = nativeSet(window.HTMLTextAreaElement.prototype);
            const filled = [], failed = [];
            Object.entries(data).forEach(([key, value]) => {
              let el = form.querySelector(`[name="${key}"]`) || form.querySelector(`#${key}`);
              if (!el) { failed.push(key); return; }
              const setter = el.tagName === 'TEXTAREA' ? textareaSet : inputSet;
              if (setter) setter.call(el, String(value)); else el.value = String(value);
              el.dispatchEvent(new Event('input',  { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              filled.push(key);
            });
            return { ok: true, msg: `✓ ${filled.join(', ')}${failed.length ? ` | ⚠ no encontrados: ${failed.join(', ')}` : ''}` };
          },
          args: [msg.form_selector || '', msg.data || {}]
        });
        const r = result[0]?.result;
        sendResponse(r?.ok ? { success: true, result: r.msg } : { success: false, error: r?.msg });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'SCREENSHOT_WITH_MAP') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const [mapResult, screenshot] = await Promise.all([
          chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
              const seen = new Set(), els = [];
              document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,[role=button]')
                .forEach((el, i) => {
                  if (i >= 25) return;
                  const rect = el.getBoundingClientRect();
                  if (!rect.width || !rect.height) return;
                  const key = `${Math.round(rect.x)},${Math.round(rect.y)}`;
                  if (seen.has(key)) return; seen.add(key);
                  els.push({ tag: el.tagName.toLowerCase(), type: el.type || '',
                    text: (el.textContent?.trim() || el.value || el.placeholder || '').slice(0, 30),
                    selector: el.id ? `#${el.id}` : (el.name ? `[name="${el.name}"]` : ''),
                    x: Math.round(rect.x), y: Math.round(rect.y) });
                });
              return els;
            }
          }),
          captureVisibleUserTab(tab, { format: 'png' })
        ]);
        sendResponse({ success: true, screenshot, elements: mapResult[0]?.result || [] });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'VISUAL_OBSERVE_ACTIVE_TAB') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const screenshot = await captureVisibleUserTab(tab, { format: 'png' });
        sendResponse({
          success: true,
          screenshot,
          tab: { id: tab.id, windowId: tab.windowId, title: tab.title, url: tab.url }
        });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'CLICK_ELEMENT') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (selector, text) => {
            let el = selector ? document.querySelector(selector) : null;
            if (!el && text) el = [...document.querySelectorAll('a,button,[role=button]')].find(e =>
              e.textContent.trim().toLowerCase().includes(text.toLowerCase()));
            if (!el) return { ok: false, msg: `Elemento no encontrado` };
            el.click();
            return { ok: true, msg: `✓ Clic en ${el.tagName.toLowerCase()}${el.id ? '#'+el.id : ''}` };
          },
          args: [msg.selector || '', msg.text || '']
        });
        const r = result[0]?.result;
        sendResponse(r?.ok ? { success: true, result: r.msg } : { success: false, error: r?.msg });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'FILL_INPUT') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (selector, value, submit) => {
            const el = document.querySelector(selector);
            if (!el) return { ok: false, msg: `Campo no encontrado: ${selector}` };
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
              || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
            if (setter) setter.call(el, value); else el.value = value;
            el.dispatchEvent(new Event('input',  { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            if (submit) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            return { ok: true, msg: `✓ "${value.slice(0,30)}" → ${selector}` };
          },
          args: [msg.selector, msg.value, !!msg.submit]
        });
        const r = result[0]?.result;
        sendResponse(r?.ok ? { success: true, result: r.msg } : { success: false, error: r?.msg });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'NAVIGATE_TO') {
    (async () => {
      try {
        if (msg.new_tab) {
          await chrome.tabs.create({ url: msg.url });
        } else {
          const tab = await getActiveUserTab(msg);
          if (tab) await chrome.tabs.update(tab.id, { url: msg.url });
        }
        sendResponse({ success: true, result: `✓ Navegando a ${msg.url}` });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'GET_PAGE_LINKS') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (filter) => {
            const links = [...document.querySelectorAll('a[href]')]
              .map(a => ({ href: a.href, text: a.textContent.trim().slice(0, 80) }))
              .filter(l => l.href && !l.href.startsWith('javascript:'))
              .filter(l => !filter || l.href.includes(filter));
            const unique = [...new Map(links.map(l => [l.href, l])).values()];
            return unique.slice(0, 100).map(l => `${l.text || '(sin texto)'}\n  ${l.href}`).join('\n');
          },
          args: [msg.filter || '']
        });
        sendResponse({ success: true, result: result[0]?.result || '(sin enlaces)' });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'FIND_ON_PAGE') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (query) => {
            const text = document.body.innerText || '', lower = text.toLowerCase(), q = query.toLowerCase();
            const hits = [];
            let idx = 0;
            while ((idx = lower.indexOf(q, idx)) !== -1 && hits.length < 5) {
              hits.push('…' + text.slice(Math.max(0, idx-80), idx+query.length+80).replace(/\n+/g, ' ') + '…');
              idx += q.length;
            }
            return hits.length ? `${hits.length} resultado(s):\n\n` + hits.join('\n\n') : null;
          },
          args: [msg.query]
        });
        sendResponse({ success: true, result: result[0]?.result || `No se encontró "${msg.query}"` });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'GET_SELECTED_TEXT') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => window.getSelection()?.toString() || ''
        });
        sendResponse({ success: true, result: result[0]?.result || '' });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'SCROLL_PAGE') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }
        const result = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (direction, amount) => {
            const docEl = document.scrollingElement || document.documentElement || document.body;
            const before = {
              windowY: Math.round(window.scrollY || docEl.scrollTop || 0),
              docTop: Math.round(docEl.scrollTop || 0),
            };

            const canScroll = el => {
              if (!el) return false;
              const style = getComputedStyle(el);
              return /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 4;
            };
            const center = document.elementFromPoint(window.innerWidth * 0.62, window.innerHeight * 0.55);
            const chain = [];
            for (let el = center; el; el = el.parentElement) chain.push(el);
            const candidates = [
              ...chain.filter(canScroll),
              ...Array.from(document.querySelectorAll('*')).filter(canScroll).sort((a, b) =>
                (b.clientHeight * b.clientWidth) - (a.clientHeight * a.clientWidth)
              ).slice(0, 5),
              docEl
            ];

            const delta = direction === 'up' ? -amount : amount;
            const applyScroll = el => {
              const start = Math.round(el === docEl ? (window.scrollY || docEl.scrollTop || 0) : el.scrollTop);
              if (direction === 'top') {
                if (el === docEl) window.scrollTo(0, 0);
                else el.scrollTop = 0;
              } else if (direction === 'bottom') {
                if (el === docEl) window.scrollTo(0, docEl.scrollHeight);
                else el.scrollTop = el.scrollHeight;
              } else if (el === docEl) {
                window.scrollBy(0, delta);
              } else {
                el.scrollBy(0, delta);
              }
              const end = Math.round(el === docEl ? (window.scrollY || docEl.scrollTop || 0) : el.scrollTop);
              return { el, start, end, moved: Math.abs(end - start) > 1 };
            };

            let used = null;
            for (const candidate of candidates) {
              used = applyScroll(candidate);
              if (used.moved || direction === 'top' || direction === 'bottom') break;
            }

            const after = {
              windowY: Math.round(window.scrollY || docEl.scrollTop || 0),
              docTop: Math.round(docEl.scrollTop || 0),
            };
            const name = used?.el === docEl ? 'documento' : (used?.el?.tagName?.toLowerCase() || 'contenedor');
            const moved = used?.moved ? `movido ${used.start}→${used.end}` : 'sin desplazamiento visible';
            return `✓ Scroll ${direction}: ${moved} en ${name}. windowY ${before.windowY}→${after.windowY}`;
          },
          args: [msg.direction || 'down', msg.amount || 500]
        });
        sendResponse({ success: true, result: result[0]?.result });
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (msg.type === 'DETECT_LLM_META') {
    (async () => {
      try {
        const url  = msg.url;
        const base = new URL(url);
        const favicon = `https://www.google.com/s2/favicons?domain=${base.hostname}&sz=64`;

        const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const html = await r.text();

        const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        let name = titleMatch?.[1]?.trim() || '';
        name = name.split(/\s*[\|\-–—·•]\s*/)[0].trim();
        if (!name) name = base.hostname.replace(/^www\./, '').split('.')[0];
        name = name.charAt(0).toUpperCase() + name.slice(1);

        sendResponse({ success: true, name, icon: favicon });
      } catch (err) {
        try {
          const base    = new URL(msg.url);
          const favicon = `https://www.google.com/s2/favicons?domain=${base.hostname}&sz=64`;
          const name    = base.hostname.replace(/^www\./, '').split('.')[0];
          sendResponse({ success: true, name: name.charAt(0).toUpperCase() + name.slice(1), icon: favicon });
        } catch {
          sendResponse({ success: false, error: err.message });
        }
      }
    })();
    return true;
  }

  if (msg.type === 'DEBUGGER_EVAL') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }

        await chrome.debugger.attach({ tabId: tab.id }, '1.3');

        const result = await chrome.debugger.sendCommand(
          { tabId: tab.id },
          'Runtime.evaluate',
          { expression: msg.code, awaitPromise: !!msg.awaitPromise, returnByValue: true }
        );

        await chrome.debugger.detach({ tabId: tab.id });

        if (result.exceptionDetails) {
          const err = result.exceptionDetails.exception?.description || result.exceptionDetails.text;
          sendResponse({ success: false, error: err });
        } else {
          sendResponse({ success: true, result: result.result?.value ?? '(sin valor)' });
        }
      } catch (err) {
        try { await chrome.debugger.detach({ tabId: msg.tabId }); } catch (_) {}
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'DEBUG_EXT') {
    (async () => {
      const steps = [];
      const elapsed = () => Date.now() - t0;
      const t0 = Date.now();
      const add = (ok, label, detail) => steps.push({ ok, label, detail, ms: elapsed() });
      try {
        add(true, 'init', 'DEBUG_EXT iniciado');

        const tab = await getActiveUserTab(msg);
        if (!tab) { add(false, 'tab', 'No se encontró pestaña activa'); sendResponse({ success: true, debug: { steps } }); return; }
        add(true, 'tab', `id=${tab.id} title="${(tab.title||'').slice(0,60)}"`);

        await chrome.debugger.attach({ tabId: tab.id }, '1.3');
        add(true, 'cdp:attach', `debugger attached`);

        const info = await chrome.debugger.sendCommand(
          { tabId: tab.id },
          'Runtime.evaluate',
          {
            expression: `(function(){
              var r = {};
              r.url = location.href;
              r.host = location.hostname;
              r.ready = document.readyState;
              r.isYT = location.hostname.includes('youtube.com');
              r.isWatch = location.pathname.startsWith('/watch');
              r.videoId = (new URLSearchParams(location.search).get('v')||'').slice(0,20);
              r.title = (document.title||'').slice(0,80);
              r.bodyLen = (document.body?.innerText||'').length;
              r.hasCS = typeof __aurora_yt_cs === 'object' ? 'yt-cs loaded' : (typeof __aurora_yt_cs);
              r.scripts = document.querySelectorAll('script[src*="yt-captures"]').length;
              return r;
            })()`,
            awaitPromise: false,
            returnByValue: true
          }
        );
        add(true, 'cdp:eval', 'Runtime.evaluate ejecutado');

        if (info.exceptionDetails) {
          add(false, 'cdp:result', info.exceptionDetails.exception?.description || info.exceptionDetails.text);
        } else {
          const v = info.result?.value;
          if (v) {
            add(true, 'page', `url="${(v.url||'').slice(0,80)}" ready=${v.ready} bodyLen=${v.bodyLen}`);
            if (v.isYT) add(true, 'yt', `videoId=${v.videoId} isWatch=${v.isWatch} scripts=${v.scripts} cs=${v.hasCS}`);
          }
        }

        await chrome.debugger.detach({ tabId: tab.id });
        add(true, 'cdp:detach', 'debugger detached');
        add(true, 'done', `total ${elapsed()}ms`);
        sendResponse({ success: true, debug: { steps } });
      } catch (err) {
        try { await chrome.debugger.detach({ tabId: msg.tabId }); } catch (_) {}
        add(false, 'error', err.message.slice(0, 200));
        sendResponse({ success: true, debug: { steps } });
      }
    })();
    return true;
  }

  if (msg.type === 'DEBUG_SIDEPANEL') {
    (async () => {
      const steps = [];
      const add = (ok, label, detail) => steps.push({ ok, label, detail });
      try {
        const tabs = await chrome.tabs.query({ url: 'chrome-extension://*/sidepanel.html' });
        if (!tabs?.length) { add(false, 'sidepanel', 'No se encontró sidepanel'); sendResponse({ success: true, debug: { steps } }); return; }
        const tab = tabs[0];
        add(true, 'sidepanel', `id=${tab.id} title="${(tab.title||'').slice(0,50)}"`);

        await chrome.debugger.attach({ tabId: tab.id }, '1.3');
        add(true, 'attach', 'debugger attached to sidepanel');

        const result = await chrome.debugger.sendCommand({ tabId: tab.id }, 'Runtime.evaluate', {
          expression: `(function(){
            var logs = window.__aurora_bridgeLog || [];
            var lastN = logs.slice(-30);
            var iframeOk = !!document.querySelector('iframe');
            var iframeSrc = document.querySelector('iframe')?.src || '';
            return {
              sidepanelUrl: location.href,
              iframe: iframeSrc,
              logCount: logs.length,
              recent: lastN.map(function(l){ return {t:l.t,type:l.type,detail:l.detail}; })
            };
          })()`,
          returnByValue: true,
          awaitPromise: false,
        });

        if (result.exceptionDetails) {
          add(false, 'eval', result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        } else {
          const v = result.result?.value;
          if (v) {
            add(true, 'info', `iframe=${v.iframe} logCount=${v.logCount}`);
            for (const entry of (v.recent || [])) {
              add(true, 'log', `${entry.type} ${JSON.stringify(entry.detail||{}).slice(0,150)}`);
            }
          }
        }

        await chrome.debugger.detach({ tabId: tab.id });
        add(true, 'detach', 'debugger detached');
        sendResponse({ success: true, debug: { steps } });
      } catch (err) {
        try { await chrome.debugger.detach({ tabId: msg.tabId }); } catch (_) {}
        add(false, 'error', err.message.slice(0, 200));
        sendResponse({ success: true, debug: { steps } });
      }
    })();
    return true;
  }

  if (msg.type === 'DEBUG_YOUTUBE') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }

        await chrome.debugger.attach({ tabId: tab.id }, '1.3');

        const result = await chrome.debugger.sendCommand(
          { tabId: tab.id },
          'Runtime.evaluate',
          {
            expression: `(async function(){
              var r = {};
              r.url = window.location.href;
              r.videoId = new URLSearchParams(window.location.search).get('v') || '';
              r.title = (document.title||'').slice(0,80);
              r.readyState = document.readyState;
              r.isYouTube = window.location.hostname.includes('youtube.com');
              r.isWatch = window.location.pathname.startsWith('/watch');
              return r;
            })()`,
            awaitPromise: true,
            returnByValue: true
          }
        );

        await chrome.debugger.detach({ tabId: tab.id });

        if (result.exceptionDetails) {
          sendResponse({ success: false, error: result.exceptionDetails.exception?.description || result.exceptionDetails.text });
        } else {
          sendResponse({ success: true, debug: result.result?.value });
        }
      } catch (err) {
        try { await chrome.debugger.detach({ tabId: msg.tabId }); } catch (_) {}
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'DEBUGGER_SCREENSHOT') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }

        await chrome.debugger.attach({ tabId: tab.id }, '1.3');

        const result = await chrome.debugger.sendCommand(
          { tabId: tab.id },
          'Page.captureScreenshot',
          { format: msg.format || 'png', quality: 80 }
        );

        await chrome.debugger.detach({ tabId: tab.id });

        sendResponse({ success: true, dataUrl: `data:image/png;base64,${result.data}` });
      } catch (err) {
        try { await chrome.debugger.detach({ tabId: msg.tabId }); } catch (_) {}
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'DEBUGGER_GET_CONSOLE') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No hay pestaña activa' }); return; }

        const duration = msg.durationMs ?? 3000;
        const logs = [];

        await chrome.debugger.attach({ tabId: tab.id }, '1.3');
        await chrome.debugger.sendCommand({ tabId: tab.id }, 'Runtime.enable');
        await chrome.debugger.sendCommand({ tabId: tab.id }, 'Log.enable');

        const onEvent = (source, method, params) => {
          if (source.tabId !== tab.id) return;
          if (method === 'Runtime.consoleAPICalled') {
            const text = params.args?.map(a => a.value ?? a.description ?? '').join(' ') || '';
            logs.push({ type: params.type, text, timestamp: params.timestamp });
          }
          if (method === 'Log.entryAdded') {
            logs.push({ type: params.entry.level, text: params.entry.text, timestamp: Date.now() });
          }
        };

        chrome.debugger.onEvent.addListener(onEvent);

        await new Promise(r => setTimeout(r, duration));

        chrome.debugger.onEvent.removeListener(onEvent);
        await chrome.debugger.detach({ tabId: tab.id });

        sendResponse({ success: true, logs });
      } catch (err) {
        try { await chrome.debugger.detach({ tabId: msg.tabId }); } catch (_) {}
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'CLIPBOARD_WRITE') {
    (async () => {
      try {
        await clipboardViaOffscreen('write', msg.text || '');
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'CLIPBOARD_READ') {
    (async () => {
      try {
        const response = await clipboardViaOffscreen('read');
        sendResponse({ ok: true, text: response.text || '' });
      } catch (err) {
        sendResponse({ ok: false, error: err.message, text: '' });
      }
    })();
    return true;
  }

  if (msg.type === 'AURORA_INJECT_TEXT_TAB') {
    (async () => {
      try {
        const tabId = msg.tabId;
        const res = await chrome.tabs.sendMessage(tabId, {
          type: 'AURORA_INJECT_TEXT',
          text: msg.text,
          send: msg.send || false,
        });
        sendResponse(res || { ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.type === 'AURORA_UI_VIEW_GET') {
    _getUiView(_routingContext(msg))
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_UI_VIEW_SET') {
    _setUiView(_routingContext(msg), msg.tab)
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_GET_ROUTING_CONTEXT') {
    getBrowserInstanceId()
      .then(browserInstanceId => sendResponse({
        ok: true,
        browserInstanceId,
        windowId: Number.isInteger(msg.windowId) ? msg.windowId : (sender.tab?.windowId ?? null),
      }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_SURFACE_STATE') {
    getBrowserInstanceId()
      .then(browserInstanceId => _recordWorkspaceSurface({
        ...msg,
        browserInstanceId,
        windowId: Number.isInteger(msg.windowId) ? msg.windowId : (sender.tab?.windowId ?? null),
      }))
      .then(snapshot => sendResponse({ ok: true, snapshot }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_RESTORE_SURFACE') {
    restoreWorkspaceSurface('explicit_request')
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'OPEN_SIDEPANEL') {
    chrome.sidePanel?.open({ windowId: msg.windowId })?.catch(() => {});
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'AURORA_BOLD_GET_CONFIG') {
    Promise.all([
      _ensureToken().then(() => fetch(AURORA + '/db/extensions/bold', { headers: _hdrs() })).then(r => r.json()).catch(() => ({})),
      _ensureAddonStates().catch(() => ({})),
    ])
      .then(([d, states]) => sendResponse({
        ok: true, config: d.config || {},
        enabled: _addonOn(states || {}, 'boldGreen'),
        auroraAccent: _currentAuroraThemeTokens().accent || '',
        auroraAnimated: _currentAuroraThemeTokens().animated === true,
      }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'AURORA_BOLD_SET_CONFIG') {
    _ensureToken()
      .then(() => fetch(AURORA + '/db/extensions/bold', {
        method: 'PUT',
        headers: _hdrs(),
        body: JSON.stringify({ enabled: msg.enabled !== false, config: msg.config || {} }),
      }))
      .then(r => r.json())
      .then(async () => {
        const settings = {};
        if (msg.config?.mode) settings.mode = msg.config.mode;
        if (msg.config?.boldColor) settings.boldColor = msg.config.boldColor;
        if (msg.config?.auroraAccent) settings.auroraAccent = msg.config.auroraAccent;
        if (typeof msg.config?.auroraAnimated === 'boolean') settings.auroraAnimated = msg.config.auroraAnimated;
        if (Object.keys(settings).length) {
          try {
            const tabs = await chrome.tabs.query({ url: _ADDON_TAB_URLS });
            for (const tab of tabs) {
              if (tab?.id) chrome.tabs.sendMessage(tab.id, { action: 'update', settings }).catch(() => {});
            }
          } catch (_) {}
        }
        sendResponse({ ok: true });
      })
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'AURORA_MSG_TIMING_GET') {
    _messageTimingReady
      .then(() => sendResponse({ ok: true, ..._messageTiming }))
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === 'AURORA_MSG_TIMING_SET') {
    _messageTimingReady
      .then(async () => {
        _messageTiming = _normalizeMessageTiming({
          ..._messageTiming,
          toolDelayMs: msg.config?.toolDelayMs ?? _messageTiming.toolDelayMs,
          autoContinueDelayMs: msg.config?.autoContinueDelayMs ?? _messageTiming.autoContinueDelayMs,
        });
        await _persistMessageTiming();
        sendResponse({ ok: true, ..._messageTiming });
      })
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  // Transporte CDP para la UI de Aurora. El mismo AuroraCdpDeliver que usa el
  // backend por ext_cmd, pero alcanzable desde la UI vía bgRequest: sin esto,
  // leer la respuesta de un proveedor dependía del relay por postMessage, que
  // no entrega con el pane parqueado (modo Oculto) — justo el caso que CDP
  // vino a resolver. Ver deml/docs/ideas/cdp-transport.md
  if (msg.type === 'AURORA_CLOUD_ASK_CDP') {
    // Transparencia estricta: si el runtime Aurora no está vivo, no tocar
    // chrome.debugger ni intentar resolver/adjuntar ningún target proveedor.
    if (!_auroraRuntimeHealthy()) {
      sendResponse({ ok: false, text: '', reason: 'aurora_offline', offline: true });
      return true;
    }
    const controller = new AbortController();
    const owner = {
      windowId: msg.__auroraContext?.windowId ?? null,
      tabId: msg.tabId != null && Number.isInteger(Number(msg.tabId)) ? Number(msg.tabId) : null,
      frameId: 0,
      paneId: String(msg.paneId || ''),
      href: String(msg.targetUrl || ''),
      targetUrl: String(msg.targetUrl || ''),
      sitio: String(msg.urlFragment || ''),
      provider: String(msg.urlFragment || ''),
    };
    const requestId = String(msg.requestId || `cloud-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    // `requestId` es identidad de entrega exactamente-una-vez. Un retry del
    // transporte se engancha a la corrida viva o reutiliza su receipt final;
    // nunca vuelve a pulsar Submit con el mismo id.
    const recovered = _auroraRecoveredCloudRuns.get(requestId);
    if (recovered?.completed === true && recovered.result) {
      sendResponse({ ...recovered.result, requestId, recovered: true, replayed: true });
      return true;
    }
    const active = _cloudAskRuns.get(requestId);
    if (active?.promise && typeof active.promise.then === 'function') {
      active.promise
        .then(result => sendResponse(_auroraRunAlive(active)
          ? { ...result, requestId, recovered: true, joined: true }
          : { ok: false, text: '', reason: 'abortado', requestId }))
        .catch(error => sendResponse({
          ok: false, text: '', reason: active.controller?.signal?.aborted ? 'abortado' : 'cdp_supervisor_error',
          error: error?.message || String(error), requestId,
        }));
      return true;
    }
    if (msg.soloLeer === true) {
      if (recovered?.resumeState?.submitted === true) {
        // No reanudar después de reload. Este branch era la segunda ruta que
        // podía volver a entregar una tool/feedback histórico al proveedor.
        _auroraRecoveredCloudRuns.delete(requestId);
        void _auroraPersistSupervisorState().catch(() => {});
        sendResponse({ ok: false, text: '', reason: 'manual_replay_required', requestId });
        return true;
      }
    }
    _auroraClearSessionStop(owner);
    const timeoutMs = Math.max(5000, Number(msg.timeoutMs) || 180000);
    const timeout = setTimeout(() => controller.abort(new DOMException('cloud_ask_timeout', 'TimeoutError')), timeoutMs + 5000);
    const run = {
      requestId, controller, owner, epoch: _auroraSessionEpoch(owner), startedAt: Date.now(),
      urlFragment: String(msg.urlFragment || ''), targetUrl: String(msg.targetUrl || ''),
      paneId: String(msg.paneId || ''),
      tabId: msg.tabId != null && Number.isInteger(Number(msg.tabId)) ? Number(msg.tabId) : null,
      timeoutMs, arranqueMs: Number(msg.arranqueMs) || 45000,
      resumeState: null,
    };
    _cloudAskRuns.set(requestId, run);
    _auroraRecoveredCloudRuns.delete(requestId);
    // Ejecutor agéntico del pane cloud. El supervisor sólo entrega el prompt y
    // lee la respuesta; no corre tools. Este watcher cycleScoped observa la
    // generación: si el proveedor emite un bloque de tool en el iframe, la
    // ejecuta y devuelve el resultado por CDP, y así hasta la respuesta final
    // sin tool. Debe armarse ANTES de que empiece la generación para ver el
    // flanco; si la respuesta no trae tool, se auto-cierra en unos polls. El
    // iframe manda; Aurora sólo ejecuta y espeja.
    if (msg.soloLeer !== true && msg.internal !== true) {
      void _vigiliaStartCdpWatch({
        type: 'VIGILIA_CDP_WATCH', activation: 'generation_start', persistent: false,
        ciclo: `cloud-ask-${requestId}`,
        origen: { ...owner },
      }, sender).catch(error => _bgMark('cloud_ask_tool_watch_failed', error?.message || String(error)));
    }
    const cloudPromise = globalThis.AuroraCloudAskSupervisor.run({
      requestId,
      urlFragment: String(msg.urlFragment || ''),
      targetUrl: String(msg.targetUrl || ''),
      paneId: String(msg.paneId || ''),
      surfaceInstanceId: String(msg.surfaceInstanceId || ''),
      tabId: msg.tabId != null && Number.isInteger(Number(msg.tabId)) ? Number(msg.tabId) : null,
      prompt: String(msg.prompt || ''),
      internal: msg.internal === true,
      soloLeer: msg.soloLeer === true,
      timeoutMs,
      arranqueMs: Number(msg.arranqueMs) || 45000,
      attachments: msg.attachments && typeof msg.attachments === 'object' ? msg.attachments : {},
      signal: controller.signal,
      onCheckpoint: checkpoint => {
        if (!_auroraRunAlive(run) || checkpoint?.submitted !== true) return;
        run.resumeState = { ...checkpoint };
        _auroraRecoveredCloudRuns.set(requestId, {
          requestId, owner: { ...owner }, epoch: run.epoch, startedAt: run.startedAt,
          urlFragment: run.urlFragment, targetUrl: run.targetUrl, paneId: run.paneId,
          tabId: run.tabId, timeoutMs: run.timeoutMs, arranqueMs: run.arranqueMs,
          resumeState: { ...checkpoint },
        });
        return _auroraPersistSupervisorState().catch(() => {});
      },
      onProgress: detail => {
        if (!_auroraRunAlive(run)) return;
        try {
          chrome.runtime.sendMessage({ type: 'AURORA_CLOUD_CDP_PROGRESS', ...detail }).catch(() => {});
        } catch (_) {}
      },
    });
    run.promise = cloudPromise;
    cloudPromise.then(async result => {
      const response = _auroraRunAlive(run)
        ? { ...result, requestId }
        : { ok: false, text: String(result?.text || ''), reason: 'abortado', requestId };
      if (_auroraRunAlive(run) && run.resumeState?.submitted === true) {
        _auroraRecoveredCloudRuns.set(requestId, {
          requestId, owner: { ...owner }, epoch: run.epoch, startedAt: run.startedAt,
          urlFragment: run.urlFragment, targetUrl: run.targetUrl, paneId: run.paneId,
          tabId: run.tabId, timeoutMs: run.timeoutMs, arranqueMs: run.arranqueMs,
          resumeState: { ...run.resumeState }, completed: true, completedAt: Date.now(), result: response,
        });
        await _auroraPersistSupervisorState().catch(() => {});
      }
      sendResponse(response);
    }).catch(async error => {
      const response = { ok: false, text: '', reason: controller.signal.aborted ? 'abortado' : 'cdp_supervisor_error', error: error?.message || String(error), requestId };
      if (!controller.signal.aborted && run.resumeState?.submitted === true) {
        _auroraRecoveredCloudRuns.set(requestId, {
          requestId, owner: { ...owner }, epoch: run.epoch, startedAt: run.startedAt,
          urlFragment: run.urlFragment, targetUrl: run.targetUrl, paneId: run.paneId,
          tabId: run.tabId, timeoutMs: run.timeoutMs, arranqueMs: run.arranqueMs,
          resumeState: { ...run.resumeState }, completed: true, completedAt: Date.now(), result: response,
        });
        await _auroraPersistSupervisorState().catch(() => {});
      }
      sendResponse(response);
    }).finally(() => {
      clearTimeout(timeout);
      if (_cloudAskRuns.get(requestId) === run) _cloudAskRuns.delete(requestId);
      const saved = _auroraRecoveredCloudRuns.get(requestId);
      if (!saved?.completed && !run.resumeState?.submitted) _auroraRecoveredCloudRuns.delete(requestId);
      void _auroraPersistSupervisorState().catch(() => {});
    });
    return true;
  }

  if (msg.type === 'AURORA_COMPACTION_READY_CDP') {
    const owner = {
      windowId: sender?.tab?.windowId ?? null,
      tabId: sender?.tab?.id ?? null,
      frameId: sender?.frameId ?? 0,
      ...(msg.origen || {}),
    };
    (async () => {
      const pending = [];
      if ([..._vigiliaExecutions.values()].some(run => _auroraSameSession(run.owner || {}, owner))) pending.push('tool_execution');
      if ([..._cloudAskRuns.values()].some(run => _auroraSameSession(run.owner || {}, owner))) pending.push('cloud_delivery');
      if (_vigiliaSteeringActual(owner)) pending.push('steering');
      if (_vigiliaMultipartDeliveries.has(_vigiliaMultipartKey(owner))) pending.push('multipart');
      const recovered = [..._auroraRecoveredCloudRuns.values()].some(record =>
        record?.completed !== true && record?.resumeState?.submitted === true
        && _auroraSameSession(record.owner || {}, owner));
      if (recovered) pending.push('recovered_delivery');
      const snapshot = await _vigiliaCdpSnapshot(owner).catch(() => null);
      if (snapshot?.generating === true) pending.push('provider_generating');
      const unique = [...new Set(pending)];
      sendResponse({
        ok: true,
        ready: unique.length === 0,
        pending: unique,
        reason: unique.length ? 'agentic_cycle_pending' : 'idle',
        error: unique.length ? `No se puede compactar todavía: ${unique.join(', ')}.` : '',
      });
    })().catch(error => sendResponse({ ok: false, ready: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.type === 'AURORA_CLOUD_ASK_CDP_ACK') {
    const requestId = String(msg.requestId || '');
    const live = _cloudAskRuns.get(requestId);
    if (live) live.acknowledged = true;
    const saved = _auroraRecoveredCloudRuns.get(requestId);
    if (saved?.completed === true) {
      _auroraRecoveredCloudRuns.delete(requestId);
      _auroraPersistSupervisorState()
        .then(() => sendResponse({ ok: true, acknowledged: true, requestId }))
        .catch(() => sendResponse({ ok: true, acknowledged: true, requestId }));
      return true;
    }
    sendResponse({ ok: true, acknowledged: false, requestId });
    return true;
  }

  if (msg.type === 'AURORA_CLOUD_ASK_CDP_CANCEL') {
    const requestId = String(msg.requestId || '');
    const run = _cloudAskRuns.get(requestId);
    if (!run) { sendResponse({ ok: true, cancelled: false, requestId }); return true; }
    try { run.controller.abort(new DOMException(String(msg.reason || 'cancelled'), 'AbortError')); } catch (_) {}
    _cloudAskRuns.delete(requestId);
    _auroraRecoveredCloudRuns.delete(requestId);
    void _auroraPersistSupervisorState().catch(() => {});
    sendResponse({ ok: true, cancelled: true, requestId });
    return true;
  }

  if (msg.type === 'AURORA_CDP_DELIVER') {
    AuroraCdpDeliver.deliver({
      urlFragment: String(msg.urlFragment || ''),
      op: String(msg.op || ''),
      payload: msg.payload,
      targetUrl: String(msg.targetUrl || ''),
      paneId: String(msg.paneId || ''),
      tabId: msg.tabId != null && Number.isInteger(Number(msg.tabId)) ? Number(msg.tabId) : null,
    })
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  if (msg.action === 'extractData') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ success: false, error: 'No active tab' }); return; }
        const result = await chrome.tabs.sendMessage(tab.id, msg);
        sendResponse(result || { success: false, error: 'Content script no respondio' });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (msg.action === 'checkTranscript') {
    (async () => {
      try {
        const tab = await getActiveUserTab(msg);
        if (!tab) { sendResponse({ available: false, error: 'No active tab' }); return; }
        const result = await chrome.tabs.sendMessage(tab.id, msg);
        sendResponse(result || { available: false, error: 'Content script no respondio' });
      } catch (err) {
        sendResponse({ available: false, error: err.message });
      }
    })();
    return true;
  }

  sendResponse({ error: 'Mensaje desconocido: '
    + (msg.type || msg.tipo || msg.action || msg.bcAction || JSON.stringify(msg).slice(0, 80)) });
  return true;
});

chrome.runtime.onStartup.addListener(async () => {
  const storage = await chrome.storage.local.get(null);
  const cutoff  = Date.now() - 7 * 24 * 60 * 60 * 1000;
  Object.keys(storage).forEach(key => {
    if (key.startsWith('yt_cache_') && storage[key]?.timestamp < cutoff) {
      chrome.storage.local.remove(key);
    }
  });

  try {
    await _restoreWorkspaceOnBoot('browser_startup');
  } catch (error) {
    console.warn('[BG] restore workspace startup:', error?.message || String(error));
  }
  _loadMessageTiming().catch(() => {});
  AuroraRelayReinjector.scan('browser_startup')
    .catch(error => console.warn('[BG] relay reinject startup:', error?.message || String(error)));
});

chrome.runtime.onInstalled.addListener(() => {
  _restoreWorkspaceOnBoot('extension_installed')
    .catch(error => console.warn('[BG] restore workspace install:', error?.message || String(error)));
  AuroraRelayReinjector.scan('extension_installed')
    .catch(error => console.warn('[BG] relay reinject install:', error?.message || String(error)));
});

setTimeout(() => {
  AuroraRelayReinjector.scan('worker_boot')
    .then(() => _auroraRecoverPersistentSupervision('worker_boot'))
    .catch(error => console.warn('[BG] relay/watch recovery boot:', error?.message || String(error)));
  _restoreWorkspaceOnBoot('worker_boot')
    .catch(error => console.warn('[BG] restore workspace boot:', error?.message || String(error)));
}, 500);

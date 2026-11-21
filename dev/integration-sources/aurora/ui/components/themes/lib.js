
export function hexToRgb(hex, fallback = [139, 92, 246]) {
  const raw = String(hex || '').trim();
  const short = /^#([\da-f])([\da-f])([\da-f])$/i.exec(raw);
  if (short) return short.slice(1).map(x => parseInt(x + x, 16));
  const full = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(raw);
  if (full) return full.slice(1).map(x => parseInt(x, 16));
  return [...fallback];
}

export function mixRgb(a, b, t) {
  const k = Math.max(0, Math.min(1, Number(t) || 0));
  return a.map((v, i) => Math.round(v + (b[i] - v) * k));
}

// Duotono monocromo: mapea una luminancia L (0 = más oscuro, 1 = más claro)
// al color del tema. Reemplaza el color directamente — no es una capa encima.
//   modo oscuro:  L=0 → negro,        L=.5 → accent, L=1 → accent aclarado
//   modo claro:   L=0 → accent hondo, L=.5 → accent, L=1 → casi blanco
// Así las escenas se pintan ya teñidas: 0 blend layers, 0 filtros.
export function tone(L, accent, light) {
  const l = L < 0 ? 0 : L > 1 ? 1 : L;
  if (light) {
    if (l <= 0.5) return accent.map(c => Math.round(c * (0.4 + 0.6 * (l / 0.5))));
    const k = (l - 0.5) / 0.5;
    return accent.map(c => Math.round(c + (255 - c) * k * 0.92));
  }
  if (l <= 0.5) return accent.map(c => Math.round(c * (l / 0.5)));
  const k = (l - 0.5) / 0.5;
  return accent.map(c => Math.round(c + (255 - c) * k * 0.62));
}

export function parseCssColor(raw, fallback = [139, 92, 246]) {
  const value = String(raw || '').trim();
  if (!value) return [...fallback];

  if (/^#[\da-f]{3}$/i.test(value) || /^#[\da-f]{6}$/i.test(value)) {
    return hexToRgb(value, fallback);
  }

  const colorMix = value.match(/color-mix\(in\s+srgb,\s*([^,]+?)\s+([\d.]+)%?\s*,\s*([^)]+)\)/i);
  if (colorMix) {
    const a = parseCssColor(colorMix[1].trim(), fallback);
    const b = parseCssColor(colorMix[3].trim(), fallback);
    return mixRgb(a, b, Number(colorMix[2]) / 100);
  }

  const rgbMatch = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgbMatch) return rgbMatch.slice(1, 4).map(n => Math.max(0, Math.min(255, Math.round(Number(n)))));

  const nums = value.match(/[\d.]+/g);
  if (nums?.length >= 3) return nums.slice(0, 3).map(n => Math.max(0, Math.min(255, Math.round(Number(n)))));

  return [...fallback];
}

let _themeColorCache = { key: '', value: null };

export function readThemeColors() {
  try {
    const root = document.documentElement;
    const animated = root.dataset.tema === 'aurora';
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const revision = root.dataset.themeRevision || '';
    const inlineStyle = root.getAttribute('style') || '';
    const key = `${revision}|${root.dataset.tema || ''}|${root.dataset.themeMode || ''}|${inlineStyle}|${animated ? Math.floor(now / 80) : 0}`;
    if (_themeColorCache.key === key && _themeColorCache.value) return _themeColorCache.value;
    const cs = getComputedStyle(root);
    const accent = parseCssColor(
      cs.getPropertyValue('--aurora-accent').trim() || cs.getPropertyValue('--accent').trim(),
      [139, 92, 246],
    );
    const edge = parseCssColor(cs.getPropertyValue('--aurora-edge').trim(), accent);
    const edgeDim = parseCssColor(
      cs.getPropertyValue('--aurora-edge-dim').trim() || cs.getPropertyValue('--aurora-accent-dim').trim(),
      accent,
    );
    const glow = cs.getPropertyValue('--aurora-edge-glow').trim()
      || cs.getPropertyValue('--aurora-accent-glow').trim()
      || cs.getPropertyValue('--aurora-glow').trim()
      || `rgba(${accent[0]},${accent[1]},${accent[2]},.18)`;
    const value = { accent, edge, edgeDim, glow };
    _themeColorCache = { key, value };
    return value;
  } catch (_) {
    return { accent: [139, 92, 246], edge: [139, 92, 246], edgeDim: [139, 92, 246], glow: 'rgba(139,92,246,.18)' };
  }
}

export function fitCanvas(canvas, ctx, { maxDpr } = {}) {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width || window.innerWidth || 1));
  const height = Math.max(1, Math.round(rect.height || window.innerHeight || 1));
  // Sin GPU cada píxel del canvas es trabajo de CPU: en render por software se
  // dibuja a 1x (mitad de píxeles que a 1.5x) sin apagar la escena.
  const cap = maxDpr != null ? maxDpr : (sceneQuality() === 'high' ? 1.5 : 1);
  const dpr = Math.max(1, Math.min(cap, window.devicePixelRatio || 1));
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { width, height, dpr };
}

export function prefersReducedMotion() {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
  catch (_) { return false; }
}

// Detección de render por software (sin aceleración por hardware): SwiftShader
// / llvmpipe / Mesa software. Una sola vez — crear un contexto WebGL no es
// gratis. Si no se puede sondear, se asume hardware (no castigar de más).
let _softwareRender = null;
export function softwareRender() {
  if (_softwareRender !== null) return _softwareRender;
  _softwareRender = false;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl') || probe.getContext('experimental-webgl');
    if (!gl) { _softwareRender = true; return true; }
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) || '') : '';
    _softwareRender = /swiftshader|llvmpipe|software|basic render|microsoft basic/i.test(renderer);
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
  } catch (_) {
    _softwareRender = false;
  }
  return _softwareRender;
}

// Marca el <html> una vez para que scenes.css ralentice las escenas CSS puras
// (las de canvas ya bajan de fps/DPR vía sceneQuality/fitCanvas).
try {
  document.documentElement.dataset.auroraSoftRender = softwareRender() ? '1' : '0';
} catch (_) {}

export function sceneQuality() {
  if (document.documentElement.dataset.motion === 'off') return 'still';
  if (prefersReducedMotion()) return 'low';
  if (softwareRender()) return 'low';       // sin GPU: escena viva pero barata
  if (esDispositivoLiviano()) return 'low';
  try {
    if ((navigator.hardwareConcurrency || 8) <= 6) return 'low';
  } catch (_) {}
  return 'high';
}

const _shared = (() => {
  const listeners = new Set();
  let observers = [];
  let lastAnimatedRead = 0;
  const FALLBACK = '#8b5cf6';

  function readFromDOM() {
    try {
      const cs = getComputedStyle(document.documentElement);
      const raw = cs.getPropertyValue('--aurora-accent').trim()
        || cs.getPropertyValue('--accent').trim();
      if (!raw) return null;
      const rgb = parseCssColor(raw, hexToRgb(FALLBACK));
      const hex = '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join('');
      return { hex, rgb };
    } catch (_) {
      return null;
    }
  }

  let state = readFromDOM() ?? { hex: FALLBACK, rgb: hexToRgb(FALLBACK) };

  function read(force = false) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const animated = document.documentElement.dataset.tema === 'aurora';
    if (!force && animated && now - lastAnimatedRead < 80) return state;
    if (animated) lastAnimatedRead = now;
    const next = readFromDOM();
    if (!next) return state;
    if (next.rgb[0] === state.rgb[0] && next.rgb[1] === state.rgb[1] && next.rgb[2] === state.rgb[2]) return state;
    state = next;
    for (const fn of listeners) fn(state);
    return state;
  }

  function ensureObserver() {
    if (observers.length) return;
    const options = { attributes: true, attributeFilter: ['data-theme', 'data-tema', 'data-theme-mode', 'style', 'class'] };
    for (const node of [document.documentElement, document.body].filter(Boolean)) {
      const observer = new MutationObserver(() => read(true));
      observer.observe(node, options);
      observers.push(observer);
    }
  }

  function teardownIfEmpty() {
    if (listeners.size > 0) return;
    observers.forEach(o => o.disconnect());
    observers = [];
  }

  return {
    get state() { return read(false); },
    sample() { return read(false); },
    subscribe(fn) {
      listeners.add(fn);
      ensureObserver();
      read(true);
    },
    unsubscribe(fn) {
      listeners.delete(fn);
      teardownIfEmpty();
    },
  };
})();

export function esDispositivoLiviano() {
  try {
    return matchMedia('(pointer: coarse)').matches || window.innerWidth < 820;
  } catch (_) {
    return false;
  }
}

export function createAccentWatcher(_defaultHex = '#8b5cf6') {
  const initial = _shared.state;
  const localState = { hex: initial.hex, rgb: initial.rgb };
  const onUpdate = (s) => { localState.hex = s.hex; localState.rgb = s.rgb; };
  const sample = () => {
    const s = _shared.sample();
    localState.hex = s.hex;
    localState.rgb = s.rgb;
    return localState;
  };

  return {
    get state() { return sample(); },
    get rgb() { return sample().rgb; },
    get hex() { return sample().hex; },
    start() { _shared.subscribe(onUpdate); },
    stop()  { _shared.unsubscribe(onUpdate); },
  };
}

let _sceneFrameId = 0;
const _sceneFrames = new Map();
let _sceneActivityInstalled = false;
let _sceneActivityObserver = null;
let _sceneIdleTimer = null;
const SCENE_IDLE_MS = 12000;

function sceneBlocked() {
  const root = document.documentElement;
  return document.hidden
    || root.dataset.motion === 'off'
    || root.dataset.auroraSceneOccluded === '1';
}

function setSceneState(state) {
  document.documentElement.dataset.auroraSceneState = state;
}

function sceneDelay(now) {
  if (sceneBlocked()) return null;
  if (document.documentElement.dataset.auroraSceneSurface === 'terminal') return 100;
  if (softwareRender()) return 140;  // ~7fps: deriva ambiental sin cargar la CPU
  return sceneQuality() === 'low' ? 100 : 42;
}

function parkSceneFrames() {
  setSceneState('parked');
  for (const job of _sceneFrames.values()) {
    if (job.timer !== null) clearTimeout(job.timer);
    if (job.raf !== null) cancelAnimationFrame(job.raf);
    job.timer = null;
    job.raf = null;
  }
}

// Congela la escena tras SCENE_IDLE_MS sin interacción: un fondo ambiental
// animándose mientras el usuario lee o escribe es coste puro. Cualquier
// pointermove/resize/focus lo reanima vía wakeSceneFrames.
function bumpSceneIdle() {
  if (_sceneIdleTimer !== null) clearTimeout(_sceneIdleTimer);
  _sceneIdleTimer = setTimeout(() => {
    _sceneIdleTimer = null;
    parkSceneFrames();
    setSceneState('idle');
  }, SCENE_IDLE_MS);
}

function wakeSceneFrames() {
  if (sceneBlocked()) {
    parkSceneFrames();
    return;
  }
  setSceneState('active');
  bumpSceneIdle();
  for (const job of _sceneFrames.values()) {
    if (job.raf !== null) continue;
    if (job.timer !== null) clearTimeout(job.timer);
    job.timer = null;
    job.raf = requestAnimationFrame(job.tick);
  }
}

function ensureSceneActivityTracking() {
  if (_sceneActivityInstalled) return;
  _sceneActivityInstalled = true;
  const options = { passive: true };
  const wakeFromPointer = event => {
    const target = event.target;
    if (target instanceof Element && target.closest('button,input,textarea,select,a,[contenteditable="true"],[role="button"]')) return;
    // Escena ya corriendo: el puntero solo reinicia el temporizador de idle,
    // sin re-planificar frames (evita subir la escena a 60fps al mover el mouse).
    if (document.documentElement.dataset.auroraSceneState === 'active') { bumpSceneIdle(); return; }
    wakeSceneFrames();
  };
  window.addEventListener('pointermove', wakeFromPointer, options);
  window.addEventListener('touchmove', wakeFromPointer, options);
  window.addEventListener('resize', wakeSceneFrames, options);
  window.addEventListener('focus', wakeSceneFrames);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) parkSceneFrames();
    else wakeSceneFrames();
  });
  _sceneActivityObserver = new MutationObserver(records => {
    const changed = new Set(records.map(record => record.attributeName));
    if (changed.has('data-motion') || changed.has('data-aurora-scene-occluded')) {
      if (sceneBlocked()) parkSceneFrames();
      else wakeSceneFrames();
      return;
    }
    wakeSceneFrames();
  });
  _sceneActivityObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-motion', 'data-aurora-scene-occluded', 'data-aurora-scene-surface', 'data-theme', 'data-tema', 'data-theme-mode'],
  });
  if (sceneBlocked()) parkSceneFrames();
  else setSceneState('active');
}

export function trackSceneActivity() {
  ensureSceneActivityTracking();
  wakeSceneFrames();
}

export function sceneFrame(callback) {
  ensureSceneActivityTracking();
  const id = ++_sceneFrameId;
  const delay = sceneDelay(performance.now());
  const tick = now => {
    const job = _sceneFrames.get(id);
    if (!job) return;
    job.raf = null;
    _sceneFrames.delete(id);
    callback(now);
  };
  const job = { raf: null, timer: null, tick };
  _sceneFrames.set(id, job);
  if (delay === null) {
    parkSceneFrames();
    return id;
  }
  setSceneState('active');
  job.timer = setTimeout(() => {
    job.timer = null;
    job.raf = requestAnimationFrame(tick);
  }, delay);
  return id;
}

export function cancelSceneFrame(id) {
  const job = _sceneFrames.get(id);
  if (!job) return;
  if (job.timer !== null) clearTimeout(job.timer);
  if (job.raf !== null) cancelAnimationFrame(job.raf);
  _sceneFrames.delete(id);
}

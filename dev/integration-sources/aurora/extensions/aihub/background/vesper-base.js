// Fuente única de la URL base de Vesper Desktop (UI + API + WS).
// La app instalada usa 127.0.0.1:7785 (desktop.rs) y los builds de
// desarrollo usan 7780. No se hardcodea: se lee de chrome.storage.local
// (vesperBaseUrl, configurable desde la extensión) y, si no hay override,
// se detecta sondeando los candidatos conocidos.
const VESPER_BASE_DEFAULT = 'http://127.0.0.1:7785';
const VESPER_BASE_CANDIDATES = ['http://127.0.0.1:7785', 'http://127.0.0.1:7780'];

let _vesperBaseCache = null;

// Persiste la última base resuelta para que los próximos arranques la prueben
// primero (a prueba de cambios de puerto: si la app se movió, se recuerda).
function _cacheVesperBase(url) {
  _vesperBaseCache = url;
  chrome.storage.local.set({ vesperResolvedBaseUrl: url }).catch(() => {});
  return url;
}

function _normalizeVesperBase(url) {
  const value = String(url || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s/]+$/.test(value) ? value : null;
}

// Override explícito (lo usa la UI de la extensión al guardar la URL).
function _setVesperBaseUrlOverride(url) {
  const normalized = _normalizeVesperBase(url);
  if (normalized) {
    _cacheVesperBase(normalized);
    chrome.storage.local.set({ vesperBaseUrl: normalized }).catch(() => {});
  } else if (url === null || url === '') {
    _vesperBaseCache = null;
    chrome.storage.local.remove(['vesperBaseUrl', 'vesperResolvedBaseUrl']).catch(() => {});
  }
  return _vesperBaseCache;
}

async function _vesperBaseUrl() {
  if (_vesperBaseCache) return _vesperBaseCache;
  try {
    const stored = await chrome.storage.local.get(['vesperBaseUrl', 'vesperResolvedBaseUrl']);
    const custom = _normalizeVesperBase(stored?.vesperBaseUrl);
    if (custom) return _cacheVesperBase(custom);
    // Última URL que funcionó (sobrevive reinicios de la extensión y cambios
    // de puerto de la app).
    const previous = _normalizeVesperBase(stored?.vesperResolvedBaseUrl);
    if (previous) {
      try {
        const response = await fetch(previous + '/', { cache: 'no-store', signal: AbortSignal.timeout(1200) });
        if (response.status < 500) return _cacheVesperBase(previous);
      } catch (_) {}
    }
  } catch (_) {}
  // Sin override: sondear instalada (7785) y dev (7780).
  for (const candidate of VESPER_BASE_CANDIDATES) {
    try {
      const response = await fetch(candidate + '/', { cache: 'no-store', signal: AbortSignal.timeout(1200) });
      if (response.status < 500) return _cacheVesperBase(candidate);
    } catch (_) {}
  }
  return _cacheVesperBase(VESPER_BASE_DEFAULT);
}

async function _vesperWsBase() {
  const base = await _vesperBaseUrl();
  return base.replace(/^http:/, 'ws:');
}

import { bootLab } from '/ui/labs/runtime/guest.js';

const root = document.getElementById('root');
const errorBox = document.getElementById('preview-error');
const params = new URLSearchParams(location.search);
const viewId = String(params.get('view') || '').trim();
const scenario = ['empty', 'content', 'real'].includes(params.get('scenario')) ? params.get('scenario') : 'empty';
const replacements = String(params.get('replacements') || '{}');
const nativeFetch = globalThis.fetch.bind(globalThis);
const MAX_STUDIO_PREVIEW_DEPTH = 1;

function resolveStudioPreviewDepth() {
  const requested = Math.max(0, Number(params.get('studioDepth') || 0) || 0);
  let ancestorDepth = 0;
  let frame = window.parent;
  const visited = new Set();
  while (frame && frame !== window && !visited.has(frame)) {
    visited.add(frame);
    try {
      const rootElement = frame.document?.documentElement;
      ancestorDepth = Math.max(ancestorDepth, Number(rootElement?.dataset?.auroraStudioDepth || 0) || 0);
      frame = frame.parent;
    } catch (_) {
      break;
    }
  }
  return Math.max(requested, ancestorDepth + 1);
}

function renderRecursionBoundary(depth) {
  const h = globalThis.preact.h;
  globalThis.preact.render(h('main', {
    class: 'min-h-screen grid place-items-center p-6 bg-aurora-bg text-aurora-text',
    'data-aurora-studio-recursion-boundary': 'true',
  }, h('section', {
    class: 'w-full max-w-lg rounded-xl border border-aurora-border bg-aurora-surface p-5 text-center',
  },
  h('div', { class: 'text-2xl mb-2' }, '↻'),
  h('strong', { class: 'block text-sm mb-2' }, 'Límite de preview alcanzado'),
  h('p', { class: 'text-xs text-aurora-text-dim' }, 'UI Studio ya está mostrando una copia de Aurora. Esta segunda repetición se detuvo para evitar un espejo infinito.'),
  h('code', { class: 'inline-block mt-3 text-[10px] text-aurora-text-muted' }, `profundidad ${depth} · máximo ${MAX_STUDIO_PREVIEW_DEPTH}`),
  )), root);
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(structuredClone(value)), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function syncThemeFromParent() {
  try {
    const source = window.parent.document.documentElement;
    const target = document.documentElement;
    const computed = window.parent.getComputedStyle(source);
    for (let index = 0; index < computed.length; index += 1) {
      const name = computed[index];
      if (!String(name).startsWith('--aurora-')) continue;
      const value = computed.getPropertyValue(name).trim();
      if (value) target.style.setProperty(name, value);
    }
    for (const attr of [...target.attributes]) if (attr.name.startsWith('data-theme')) target.removeAttribute(attr.name);
    for (const attr of source.attributes) if (attr.name.startsWith('data-theme')) target.setAttribute(attr.name, attr.value);
  } catch (_) {}
}

function isolateData(fixture = {}, { useRealData = false } = {}) {
  const routes = fixture.fetch && typeof fixture.fetch === 'object' ? fixture.fetch : {};
  globalThis.fetch = async (input, init = {}) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request?.url || String(input), location.href);
    const method = String(init.method || request?.method || 'GET').toUpperCase();
    // Escenario 'real': CERO aislamiento -- toda request pega al backend de
    // verdad, GET/POST/PUT/DELETE por igual. Antes sólo dejaba pasar GET
    // ("Actual · lectura"); crear una sesión, mandar un mensaje, etc. seguían
    // devolviendo el 409 aislado. Ahora es la app real de verdad: crear una
    // sesión acá crea una sesión real, gasta tokens reales.
    if (useRealData) return nativeFetch(input, init);
    if (method === 'GET' && Object.prototype.hasOwnProperty.call(routes, url.pathname)) return jsonResponse(routes[url.pathname]);
    return jsonResponse({ ok: false, preview: true, error: `Datos aislados: ${method} ${url.pathname}` }, method === 'GET' ? 404 : 409);
  };

  // Mismo criterio para WebSocket/EventSource: en 'real' quedan intactos
  // (nativos). Antes SIEMPRE se stubbeaban sin importar el escenario -- por
  // eso un chat en vivo mostraba "Sin conexión" incluso en modo real.
  if (useRealData) return;

  class PreviewSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    readyState = PreviewSocket.CLOSED;
    addEventListener() {} removeEventListener() {} send() {} close() {}
  }
  try { Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: PreviewSocket }); } catch (_) {}
  try { Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: PreviewSocket }); } catch (_) {}
}

async function boot() {
  if (!viewId) throw new Error('Falta view en el preview de Vista Aurora');
  const studioDepth = resolveStudioPreviewDepth();
  document.documentElement.dataset.auroraStudioDepth = String(studioDepth);
  if (studioDepth > MAX_STUDIO_PREVIEW_DEPTH) {
    syncThemeFromParent();
    renderRecursionBoundary(studioDepth);
    document.documentElement.dataset.auroraStudioRecursionBlocked = 'true';
    return;
  }
  const descriptorResponse = await fetch(`/labs/studio/views/${encodeURIComponent(viewId)}?v=${Date.now()}`, { cache: 'no-store' });
  if (!descriptorResponse.ok) throw new Error(`Vista ${viewId} → HTTP ${descriptorResponse.status}`);
  const descriptor = await descriptorResponse.json();

  syncThemeFromParent();
  try {
    const observer = new MutationObserver(syncThemeFromParent);
    observer.observe(window.parent.document.documentElement, { attributes: true });
    window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  } catch (_) {}

  isolateData(descriptor.fixtures?.[scenario] || {}, { useRealData: scenario === 'real' });
  await bootLab({ id: `core-view-preview:${viewId}` });
  const moduleUrl = new URL(`/labs/studio/modules/${encodeURIComponent(viewId)}/${descriptor.graph.entry}`, location.href);
  moduleUrl.searchParams.set('replacements', replacements);
  const module = await import(moduleUrl.href);
  const Component = descriptor.export === 'auto'
    ? (module.default || Object.values(module).find(value => typeof value === 'function'))
    : descriptor.export === 'default' ? module.default : module[descriptor.export];
  if (typeof Component !== 'function') throw new Error(`${descriptor.entry} no exporta ${descriptor.export}`);
  const props = {};
  for (const [name, value] of Object.entries(descriptor.props || {})) props[name] = value === 'noop' ? (() => {}) : value;
  globalThis.preact.render(globalThis.preact.h(Component, props), root);
  document.documentElement.dataset.auroraStudioView = viewId;
  document.documentElement.dataset.auroraStudioScenario = scenario;
}

boot().catch(error => {
  errorBox.hidden = false;
  errorBox.textContent = error?.stack || error?.message || String(error);
});

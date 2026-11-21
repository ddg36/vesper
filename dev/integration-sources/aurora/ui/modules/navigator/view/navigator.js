const html = (...args) => globalThis.html(...args);
const { useState, useEffect, useRef, useCallback, useMemo } = globalThis.preactHooks;

import { Button } from '../../../components/basics/button/Button.js';
import { Icon } from '../../../components/basics/_shared/Icon.js';
import { Input } from '../../../components/basics/input/Input.js';
import { Empty } from '../../../components/basics/empty/Empty.js';
import { usePersistedState } from '../../../components/shared/persisted-state.js';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import AgentePanel, { crearControladorAgente } from './agente.js';

// NAVIGATOR-AURORA — navegador multi-panel.
//
// Esta vista sólo dibuja el "cromo": barra de URL + acciones por panel y un
// SLOT vacío por cada panel. Los <iframe> reales los monta la extensión en
// #nav-layer (ver aurora-bridge.js -> syncNavPanes), fuera del iframe de
// Aurora UI. Acá se reportan los rects de cada slot y se piden acciones.
// El historial (atrás/adelante) vive acá; la URL real llega por AURORA_NAV_URL
// (background/navigator.js la resuelve vía webNavigation, SOP no deja leerla
// del iframe cross-origin).

const MAX_PANES = 6;
const MAX_HIST = 50;
const navCaps = () => (globalThis.__aurora_extContext?.value?.caps || []).includes('navPanes');
const sinHash = u => String(u || '').replace(/#.*$/, '');

function normalizarUrl(valor) {
  const t = String(valor || '').trim();
  if (!t) return '';
  if (/^https?:\/\//i.test(t) || /^about:/i.test(t)) return t;
  if (/^[\w-]+(\.[\w-]+)+([/:?#].*)?$/.test(t)) return `https://${t}`;
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`;
}

const PRESETS = [
  { label: 'Aurora', url: `${location.origin}/ui/` },
  { label: 'ChatGPT', url: 'https://chatgpt.com/' },
  { label: 'YouTube', url: 'https://www.youtube.com/' },
  { label: 'Wikipedia', url: 'https://es.wikipedia.org/' },
];

let _uid = 0;
// Ids ESTABLES entre remounts: cada id es un <iframe> vivo en la extensión.
// Regenerarlos hace que syncNavPanes destruya y recree todos los frames.
function panelDesde(entrada) {
  const url = String(entrada?.url || entrada || '');
  let id = String(entrada?.id || '');
  const n = Number(/^nav-(\d+)$/.exec(id)?.[1]);
  if (Number.isFinite(n)) _uid = Math.max(_uid, n);
  if (!id) id = `nav-${++_uid}`;
  return { id, url, draft: url, live: url, sandbox: !!entrada?.sandbox, hist: url ? [url] : [], hi: 0 };
}

const agenteCtl = crearControladorAgente();

export default function Navigator({ active = true } = {}) {
  const [persist, setPersist] = usePersistedState('navigator_panes_v1', null);
  const [panes, setPanes] = useState(() => [panelDesde(PRESETS[1]), panelDesde(PRESETS[0])]);
  const [activo, setActivo] = useState(null);
  const [agentOpen, setAgentOpen] = usePersistedState('navigator_agent_open_v1', false);

  const irARef = useRef(null);

  // AI view: control de paneles + acciones agénticas (execute/status/list_runs).
  useEffect(() => registerAIView({
    id: 'navigator',
    description: 'Navegador multi-panel: abre URLs en paneles iframe y, con el cajón Agente, corre navegación autónoma orientada a un objetivo.',
    actions: {
      ...agenteCtl.acciones,
      list_panes: {
        description: 'Lista los paneles abiertos y su URL actual.',
        readOnly: true,
        run: () => panesRef.current.map((p, i) => ({ id: p.id, index: i, url: p.live || p.url, sandbox: !!p.sandbox })),
      },
      open_url: {
        description: 'Abre una URL en un panel (por índice; sin índice usa el panel activo o crea uno).',
        input: { url: { type: 'string', required: true }, pane: { type: 'number' } },
        run: ({ url, pane }) => {
          const lista = panesRef.current;
          const idx = Number.isInteger(pane) ? pane : lista.findIndex(p => p.id === activoRef.current);
          const target = lista[idx] || lista[0];
          if (!target) throw new Error('No hay panel disponible');
          irARef.current(target.id, url);
          return { pane: target.id, url };
        },
      },
    },
  }), [panes, agentOpen]);

  const panesRef = useRef(panes);
  panesRef.current = panes;
  const activoRef = useRef(activo);
  activoRef.current = activo;
  const activeRef = useRef(active);
  activeRef.current = active;
  const rectsRef = useRef(new Map());

  const tocado = useRef(false);
  useEffect(() => {
    if (tocado.current || persist == null) return;
    tocado.current = true;
    const g = Array.isArray(persist.panes) ? persist.panes : [];
    if (g.length) setPanes(g.slice(0, MAX_PANES).map(panelDesde));
  }, [persist]);

  const firma = panes.map(p => `${p.id}|${p.live || p.url}|${p.sandbox ? 's' : ''}`).join('\n');
  useEffect(() => {
    if (!tocado.current) return;
    setPersist({ panes: panesRef.current.map(p => ({ id: p.id, url: p.live || p.url, sandbox: p.sandbox })) });
  }, [firma]);

  // --- envío de estado a la extensión ----------------------------------
  const post = useCallback((type, extra = {}) => {
    try { window.parent.postMessage({ type, ...extra }, '*'); } catch (_) {}
  }, []);

  const report = useCallback((hidden) => {
    const oculto = hidden === undefined ? !activeRef.current : hidden;
    const lista = panesRef.current.map((p, i) => {
      const el = document.querySelector(`[data-nav-slot="${p.id}"]`);
      const r = el?.getBoundingClientRect?.();
      if (r && r.width >= 2 && r.height >= 2) {
        rectsRef.current.set(p.id, { left: r.left, top: r.top, width: r.width, height: r.height });
      }
      const rect = rectsRef.current.get(p.id) || { left: 0, top: 0, width: 1, height: 1 };
      return { id: p.id, url: p.live || p.url, rect, active: p.id === activoRef.current, sandbox: !!p.sandbox, index: i };
    });
    post('AURORA_NAV_PANES', { panes: lista, hidden: oculto });
  }, [post]);

  // Estructura (ids + urls + sandbox + panel activo): re-enviar SIN teardown.
  useEffect(() => {
    if (!navCaps() || !active) return;
    report(false);
  }, [firma, activo, active, report]);

  // Rects: rAF / ResizeObserver / scroll / resize. Sólo posiciones.
  useEffect(() => {
    if (!navCaps() || !active) return undefined;
    let raf = 0;
    const tick = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => report(false)); };
    tick();
    const t = setTimeout(() => report(false), 90);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(tick) : null;
    document.querySelectorAll('[data-nav-slot]').forEach(el => ro?.observe(el));
    window.addEventListener('resize', tick);
    window.addEventListener('scroll', tick, true);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
      ro?.disconnect();
      window.removeEventListener('resize', tick);
      window.removeEventListener('scroll', tick, true);
    };
  }, [panes.length, active, report]);

  useEffect(() => { if (navCaps()) report(!active); }, [active, report]);
  useEffect(() => () => { if (navCaps()) post('AURORA_NAV_PANES_PARK'); }, [post]);

  // URL real reportada por la extensión -> actualizar historial del panel.
  useEffect(() => {
    const onMsg = e => {
      if (e.data?.type !== 'AURORA_NAV_URL') return;
      const { paneId, url } = e.data;
      if (!url) return;
      setPanes(prev => prev.map(p => {
        if (p.id !== paneId) return p;
        const draft = p.draft === p.live ? url : p.draft;
        const h = p.hist.length ? p.hist : [p.live || p.url].filter(Boolean);
        const hi = p.hist.length ? p.hi : 0;
        const cur = h[hi];
        if (sinHash(url) === sinHash(cur)) {
          const hist = h.slice(); hist[hi] = url;
          return { ...p, hist, hi, live: url, draft };
        }
        if (sinHash(url) === sinHash(h[hi - 1])) return { ...p, live: url, draft, hi: hi - 1 };
        if (sinHash(url) === sinHash(h[hi + 1])) return { ...p, live: url, draft, hi: hi + 1 };
        const hist = h.slice(0, hi + 1);
        hist.push(url);
        const recortado = hist.slice(-MAX_HIST);
        return { ...p, hist: recortado, hi: recortado.length - 1, live: url, draft };
      }));
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // --- acciones --------------------------------------------------------
  const patch = useCallback((id, campos) => {
    setPanes(prev => prev.map(p => (p.id === id ? { ...p, ...campos } : p)));
  }, []);

  const irA = useCallback((id, valor) => {
    const url = normalizarUrl(valor);
    if (!url) return;
    tocado.current = true;
    patch(id, { url, draft: url, live: url });
    post('AURORA_NAV_ACTION', { paneId: id, action: 'navigate', url });
  }, [patch, post]);
  irARef.current = irA;

  const recargar = useCallback(id => post('AURORA_NAV_ACTION', { paneId: id, action: 'reload' }), [post]);

  const irEnHistorial = useCallback((id, delta) => {
    setPanes(prev => prev.map(p => {
      if (p.id !== id) return p;
      const destino = p.hi + delta;
      if (destino < 0 || destino >= p.hist.length) return p;
      post('AURORA_NAV_ACTION', { paneId: id, action: 'navigate', url: p.hist[destino] });
      return p; // el commit real llega por AURORA_NAV_URL y mueve hi
    }));
  }, [post]);

  const toggleSandbox = useCallback(id => {
    tocado.current = true;
    setPanes(prev => prev.map(p => (p.id === id ? { ...p, sandbox: !p.sandbox } : p)));
  }, []);

  const cerrar = useCallback(id => {
    tocado.current = true;
    setPanes(prev => (prev.length <= 1 ? prev : prev.filter(p => p.id !== id)));
    rectsRef.current.delete(id);
  }, []);

  const agregar = useCallback(() => {
    tocado.current = true;
    setPanes(prev => (prev.length >= MAX_PANES ? prev : [...prev, panelDesde(PRESETS[0])]));
  }, []);

  const panelObjetivo = useMemo(
    () => (activo && panes.some(p => p.id === activo) ? activo : panes[0]?.id),
    [activo, panes],
  );

  if (!navCaps()) {
    return html`
      <div class="h-full flex items-center justify-center">
        <${Empty} icon="globe" title="Navegador multi-panel"
          description="Requiere la extensión de browser de Aurora activa en esta ventana." />
      </div>`;
  }

  return html`
    <div class="flex h-full min-h-0" style=${agentOpen ? 'flex-direction:column;' : ''}>
      <div class="flex flex-col flex-1 min-h-0">
        <header class="flex items-center gap-2 px-3 py-2 flex-wrap" style="border-bottom:1px solid var(--aurora-border);">
          <span class="flex items-center gap-1.5 text-sm font-medium" style="color:var(--aurora-text);">
            <${Icon} name="globe" size=${14}/> Navegador
          </span>
          <span class="flex items-center gap-1">
            ${PRESETS.map(p => html`
              <${Button} variant="ghost" size="sm" title=${`${p.url} → panel activo`}
                onClick=${() => panelObjetivo && irA(panelObjetivo, p.url)}>${p.label}<//>`)}
          </span>
          <span class="flex-1"></span>
          <${Button} size="sm" icon="globe" variant="outline" active=${agentOpen}
            onClick=${() => setAgentOpen(v => !v)}
            title="Navegación autónoma orientada a un objetivo">Agente<//>
          <${Button} size="sm" icon="plus" variant="outline" onClick=${agregar}
            disabled=${panes.length >= MAX_PANES}>Panel<//>
        </header>
        <div class="flex-1 min-h-0 grid gap-2 p-2" style=${`grid-template-columns:repeat(${panes.length},minmax(0,1fr))`}>
          ${panes.map(p => html`
            <div key=${p.id}
              class="flex flex-col min-w-0 rounded-md overflow-hidden"
              style=${`border:1px solid ${p.id === activo ? 'var(--aurora-accent)' : 'var(--aurora-border)'};`}
              onMouseDownCapture=${() => setActivo(p.id)}>
              <div class="flex items-center gap-1 px-1.5 py-1" style="border-bottom:1px solid var(--aurora-border);">
                <${Button} variant="ghost" size="sm" iconOnly icon="chevronLeft" title="Atrás"
                  disabled=${p.hi <= 0} onClick=${() => irEnHistorial(p.id, -1)} />
                <${Button} variant="ghost" size="sm" iconOnly icon="chevronRight" title="Adelante"
                  disabled=${p.hi >= p.hist.length - 1} onClick=${() => irEnHistorial(p.id, 1)} />
                <${Button} variant="ghost" size="sm" iconOnly icon="refresh" title="Recargar este panel"
                  onClick=${() => recargar(p.id)} />
                <${Input} class="flex-1 min-w-0" style="height:26px;font-size:12px;" value=${p.draft}
                  spellcheck=${false}
                  placeholder="URL o búsqueda"
                  onFocus=${() => setActivo(p.id)}
                  onInput=${e => patch(p.id, { draft: e.currentTarget.value })}
                  onKeyDown=${e => { if (e.key === 'Enter') { e.preventDefault(); irA(p.id, e.currentTarget.value); } }} />
                <${Button} variant="ghost" size="sm" iconOnly icon="link" active=${p.sandbox}
                  title=${p.sandbox ? 'Modo aislado ON (sitios que rompen el iframe)' : 'Modo aislado OFF'}
                  onClick=${() => toggleSandbox(p.id)} />
                <${Button} variant="ghost" size="sm" iconOnly icon="arrowDiagonal" title="Abrir en pestaña real (para loguearte)"
                  onClick=${() => { const u = p.live || p.url; if (u) window.open(u, '_blank', 'noopener'); }} />
                <${Button} variant="ghost" size="sm" iconOnly icon="close" title="Cerrar panel"
                  disabled=${panes.length <= 1} onClick=${() => cerrar(p.id)} />
              </div>
              <div class="flex-1 min-h-0 flex items-center justify-center text-xs" data-nav-slot=${p.id} style="color:var(--aurora-text-dim);">
                <span class="truncate px-2">${p.live || p.url || 'panel'}</span>
              </div>
            </div>`)}
        </div>
      </div>
      ${agentOpen && html`<${AgentePanel} controlador=${agenteCtl.ref} onClose=${() => setAgentOpen(false)} />`}
    </div>`;
}

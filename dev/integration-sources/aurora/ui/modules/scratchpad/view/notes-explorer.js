// Explorador unificado: modos Leer / Mapa doc / Workspace / Tareas / Buscar
// sobre el corpus combinado (paginas de Notas + archivos .md reales).
// Sin sidebar propio: la lista de archivos/paginas vive en el nav de Notas
// (ScratchpadNavContent), este componente solo es el area de contenido.
// Adaptado de ui/modules/md-reader/view/md-reader.js, con bugs A/B/C/E/F
// corregidos durante el port (ver plan de fusion).
const html = (...args) => globalThis.html(...args);
const { useState, useEffect, useLayoutEffect, useMemo, useRef } = globalThis.preactHooks;

import { leer } from '../../../components/shared/aurora-files.js';
// "Abrir en el explorador del sistema" usa todavía el bridge legacy de shell
// (no el acceso de archivos); ver el comentario en aurora-files.js.
import { abrirEnExplorador } from '../../md-reader/scripts/fs.js?v=v2-aurora-workspace';
import { buildUnifiedCorpus, isVirtualPath, virtualPathToPageId } from '../scripts/notes-corpus.js';
import {
  buildWorkspaceGraph, indexHeadings, makeFileIndex, posixBasename,
  renderGraphDetails, renderGraphHtml, renderMarkdown, resolveMarkdownHref, statsForGraph,
} from '../../../components/shared/markdown-parser.js';
import { Toast } from '../../../components/shared/toast.js';
import { Button } from '../../../components/Button.js';
import { Chip } from '../../../components/Chip.js';
import { AutoFitChips } from '../../../components/shared/iconButton.js';
import { Empty } from '../../../components/Empty.js';
import { Input } from '../../../components/Input.js';
import { MODE_TABS, GraphMapEmptyState, TasksEmptyState } from '../../../components/shared/markdown-workspace-panels.js';
import { Portal } from '../../../components/shared/Portal.js';
import { Lightbox } from '../../../components/shared/image-lightbox.js';

const DEFAULT_FILTERS = {
  file: true, heading: true, tag: true, task: true, 'task-done': true,
  image: true, asset: true, code: true, table: true,
  wikilink: true, 'markdown-link': true, external: true, missing: true,
};

const FILTER_LABELS = {
  file: 'Archivos', heading: 'Secciones', tag: 'Tags', task: 'Tareas', 'task-done': 'Hechas',
  image: 'Imágenes', asset: 'Assets', code: 'Código', table: 'Tablas',
  wikilink: 'Wikilinks', 'markdown-link': 'Links', external: 'Externos', missing: 'Faltantes',
};


function clsx(...items) { return items.filter(Boolean).join(' '); }

function relativeToRoot(path, root) {
  if (!path) return '';
  if (isVirtualPath(path)) return path;
  const cleanRoot = String(root || '').replace(/\/+$/, '');
  return String(path).startsWith(`${cleanRoot}/`) ? String(path).slice(cleanRoot.length + 1) : String(path);
}

function formatNumber(value) { return Number(value || 0).toLocaleString('es'); }

function documentStats(content, rendered, docGraph) {
  const text = String(content || '').trim();
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const nodes = docGraph?.nodes || [];
  return {
    words,
    minutes: words ? Math.max(1, Math.ceil(words / 220)) : 0,
    headings: rendered?.headings?.length || 0,
    tasks: nodes.filter(n => n.type === 'task' || n.type === 'task-done').length,
  };
}

function Stat({ label, value }) { return html`<div class="mdr-stat"><span>${formatNumber(value)}</span><small>${label}</small></div>`; }
function PanelSection({ title, children }) { return html`<div class="mdr-panel-section"><div class="mdr-section-label">${title}</div><div class="mdr-section-body">${children}</div></div>`; }
function Pill({ label, value }) { return html`<span class="mdr-pill"><strong>${value}</strong>${label}</span>`; }

/**
 * @param {object} props
 * @param {object} props.doc - doc actual de scratchpad
 * @param {(page:object)=>string} props.exportarPaginaMd
 * @param {(pageId:string, opts?:{surface?:string}) => void} props.onOpenPage
 * @param {(path:string, contenido:string) => Promise<any>} props.escribirNota
 * @param {string} props.root
 * @param {Array} props.realFiles
 * @param {Map<string,string>} props.realTexts
 * @param {() => Promise<any>} props.onFilesChanged
 * @param {{path:string, token:number}|null} props.openPath - senal del nav para abrir un path
 * @param {string} [props.mode]
 * @param {(mode:string)=>void} [props.onModeChange]
 */
export function NotesExplorer({
  doc, exportarPaginaMd, onOpenPage, escribirNota,
  root, realFiles = [], realTexts = new Map(), onFilesChanged, openPath,
  mode: modeProp, onModeChange, onHeadingsChange, onStatsChange,
  restoreToken, restoreTargetLine, restoreFallbackScrollTop,
  toolbarSlotId = 'sp-explorer-toolbar-slot',
}) {
  const [activePath, setActivePath] = useState(null);
  const [content, setContent] = useState('');
  const [rawDirty, setRawDirty] = useState(false);
  const [rendered, setRendered] = useState(null);
  const [docGraph, setDocGraph] = useState({ nodes: [], edges: [] });
  const [workspaceGraph, setWorkspaceGraph] = useState({ nodes: [], edges: [], stats: {} });
  const [modeState, setModeState] = useState('read');
  const mode = modeProp ?? modeState;
  const setMode = onModeChange ?? setModeState;
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [selectedNode, setSelectedNode] = useState(null);
  const [activeHeading, setActiveHeading] = useState(null);
  const [editMode, setEditMode] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  // El panel de Filtros solo tiene contenido en Workspace (ver drawer mas
  // abajo) -- si cambias de modo con el panel abierto, cerrarlo para no
  // dejarlo pegado mostrando un drawer vacio.
  useEffect(() => { if (mode !== 'workspace') setPanelOpen(false); }, [mode]);
  const [sidePanelOpen, setSidePanelOpen] = useState(true);
  const [lastOpenToken, setLastOpenToken] = useState(0);
  const lastRestoreTokenRef = useRef(-1);

  const corpus = useMemo(() => buildUnifiedCorpus({ doc, exportarPaginaMd, realFiles, realTexts }),
    [doc, exportarPaginaMd, realFiles, realTexts]);

  // El corpus combinado ya esta en memoria y su grafo se arma en decenas de
  // milisegundos. Antes se construia igualmente y DESPUES se enviaban miles
  // de nodos/edges a /db/mdreader/index. Ese cache no ahorraba el calculo,
  // bloqueaba SQLite durante la entrada a Scratchpad y, como no persistia la
  // firma, se reescribia en cada montaje. Scratchpad no usa ese indice: las
  // notas viven en scratchpad_paginas y el grafo es una proyeccion efimera.
  useEffect(() => {
    setWorkspaceGraph(buildWorkspaceGraph(corpus.files, corpus.texts, activePath));
  }, [corpus, root]);

  // Senal del nav: abrir un path especifico.
  useEffect(() => {
    if (!openPath || openPath.token === lastOpenToken) return;
    setLastOpenToken(openPath.token);
    openItem(openPath.path);
  }, [openPath]);

  // Sync con la pagina activa real (doc.activePageId): si cambia -- porque
  // el usuario la selecciono en el nav de Notas, o porque se creo una nueva
  // -- el Explorer tiene que seguirla. Antes esto solo corria una vez al
  // montar y el Explorer quedaba pegado en la primera pagina para siempre.
  // useLayoutEffect (no useEffect): corre sincrono antes del primer paint.
  // Con useEffect, NotesExplorer pintaba una vez vacio/corto y recien un
  // frame despues (via rAF) el contenido real -- eso hacia que restaurar el
  // scroll (ver scratchpad.js) se clampeara a 0 contra un contenedor
  // todavia sin altura real. Sincrono evita ese frame intermedio.
  useLayoutEffect(() => {
    if (!doc?.activePageId) return;
    openItem(`scratchpad://${doc.activePageId}`, corpus);
  }, [doc?.activePageId]);

  // Primera apertura si no hay pagina activa (doc vacio) pero si hay archivos reales.
  useLayoutEffect(() => {
    if (activePath || doc?.activePageId || !corpus.files.length) return;
    openItem(corpus.files[0].path, corpus);
  }, [corpus.files.length]);

  // El outline del doc activo se muestra en el nav de Notas (izquierda), no
  // en el contenido: se lo reportamos al padre. useLayoutEffect (no
  // useEffect): useEffect en este build de Preact se difiere via rAF, un
  // frame de lag entre "contenido cambio" y "outline se entera". Sincrono.
  useLayoutEffect(() => {
    onHeadingsChange?.(mode === 'read' ? (rendered?.headings || []) : []);
  }, [mode, rendered]);

  // Stats del doc activo (min/palabras/secciones): ya no se muestran en un
  // header propio arriba del contenido (duplicaba el titulo, que ya esta en
  // la cabecera de la pagina) -- se reportan para mostrarse junto al pie de
  // stats de bloques.
  useLayoutEffect(() => {
    onStatsChange?.(mode === 'read' && rendered ? documentStats(content, rendered, docGraph) : null);
  }, [mode, rendered, content, docGraph]);

  // Restaurar posicion al entrar desde Bloques (ver scratchpad.js): esto
  // corre DESDE ADENTRO, en el mismo ciclo sincrono en que `rendered` se
  // resuelve -- no desde el padre, que corria contra el primer render
  // (vacio) antes de que openItem terminara. Sin timers: si `rendered`
  // todavia no esta listo, no consume el token y vuelve a intentar cuando
  // cambie (mismo effect, disparado por su propio contenido, no por reloj).
  useLayoutEffect(() => {
    if (restoreToken === undefined || restoreToken === lastRestoreTokenRef.current) return;
    if (mode !== 'read') { lastRestoreTokenRef.current = restoreToken; return; }
    if (!rendered) return;
    lastRestoreTokenRef.current = restoreToken;
    // Por numero de linea del markdown exportado, no por indice de heading:
    // notas sin bloques de titulo (todo en 1-2 parrafos con "##" adentro)
    // no tienen ningun heading-bloque del lado Bloques para indexar, asi que
    // el indice quedaba vacio y siempre caia al inicio. La linea es una
    // coordenada que existe SIEMPRE (todo elemento renderizado tiene
    // data-md-line), sea heading, parrafo, tarea o fila de tabla.
    const host = document.getElementById('notes-explorer-scroll');
    const nodes = host ? [...host.querySelectorAll('[data-md-line]')] : [];
    let el = null;
    if (restoreTargetLine != null && nodes.length) {
      el = nodes[0];
      for (const node of nodes) {
        if (parseInt(node.getAttribute('data-md-line'), 10) <= restoreTargetLine) el = node; else break;
      }
    }
    if (el) { el.scrollIntoView({ block: 'start' }); return; }
    const scroller = document.querySelector('.sp-doc-scroll');
    if (scroller) scroller.scrollTop = restoreFallbackScrollTop || 0;
  }, [restoreToken, rendered, mode]);

  const visibleWorkspaceNodes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const types = new Set(Object.entries(filters).filter(([, v]) => v).map(([k]) => k));
    return (workspaceGraph.nodes || []).filter(n => types.has(n.type) && (!q || `${n.label} ${n.detail} ${n.path || ''}`.toLowerCase().includes(q)));
  }, [workspaceGraph, query, filters]);

  const filteredWorkspaceGraph = useMemo(() => {
    const ids = new Set(visibleWorkspaceNodes.map(n => n.id));
    return { nodes: visibleWorkspaceNodes, edges: (workspaceGraph.edges || []).filter(e => ids.has(e.from) && ids.has(e.to)), stats: workspaceGraph.stats || {} };
  }, [visibleWorkspaceNodes, workspaceGraph]);

  const taskList = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (workspaceGraph.nodes || []).filter(n => n.type === 'task' || n.type === 'task-done')
      .filter(n => !q || `${n.label} ${n.path || ''}`.toLowerCase().includes(q)).slice(0, 300);
  }, [workspaceGraph, query]);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return (workspaceGraph.nodes || []).filter(n => `${n.label} ${n.detail} ${n.path || ''}`.toLowerCase().includes(q)).slice(0, 200);
  }, [workspaceGraph, query]);

  function openItem(path, unifiedCorpus = corpus) {
    if (isVirtualPath(path)) {
      const pageId = virtualPathToPageId(path);
      const page = (doc?.pages || []).find(p => p.id === pageId);
      if (!page) return;
      const text = exportarPaginaMd(page);
      const fileIndex = makeFileIndex(unifiedCorpus.files);
      const headingIndex = new Map([...unifiedCorpus.texts.entries()].map(([p, t]) => [p, indexHeadings(t)]));
      const parsed = renderMarkdown(text, path, fileIndex, headingIndex);
      setActivePath(path); setContent(text); setRawDirty(false);
      setRendered(parsed); setDocGraph(parsed.parsed);
      setEditMode(false); setSelectedNode(null);
      return;
    }
    openFile(path, unifiedCorpus.texts);
  }

  async function openFile(path, texts = corpus.texts) {
    try {
      const text = texts.has(path) ? texts.get(path) : await leer(path);
      const fileIndex = makeFileIndex(corpus.files.some(f => f.path === path) ? corpus.files : [...corpus.files, { path, name: posixBasename(path), type: 'file' }]);
      const headingIndex = new Map([...corpus.texts.entries()].map(([p, t]) => [p, indexHeadings(t)]));
      if (!headingIndex.has(path)) headingIndex.set(path, indexHeadings(text));
      const parsed = renderMarkdown(text, path, fileIndex, headingIndex);
      setActivePath(path); setContent(text); setRawDirty(false);
      setRendered(parsed); setDocGraph(parsed.parsed);
      setEditMode(false); setSelectedNode(null);
    } catch (e) {
      Toast.show('No se pudo abrir: ' + e.message, 'error');
    }
  }

  function reparse(text) {
    const fileIndex = makeFileIndex(corpus.files);
    const headingIndex = new Map([...corpus.texts.entries()].map(([p, t]) => [p, indexHeadings(t)]));
    headingIndex.set(activePath, indexHeadings(text));
    const parsed = renderMarkdown(text, activePath, fileIndex, headingIndex);
    setRendered(parsed); setDocGraph(parsed.parsed);
  }

  async function guardarEnNotas() {
    if (!activePath || isVirtualPath(activePath)) return;
    if (!escribirNota) return;
    await escribirNota(activePath, content);
    setRawDirty(false);
    Toast.show('Guardado en tus Notas. El archivo original no se modificó.', 'success');
    onOpenPage?.(null, { surface: 'blocks' });
  }

  async function toggleTask(line) {
    if (!activePath || isVirtualPath(activePath)) return;
    const lines = content.split('\n');
    const idx = Math.max(0, Number(line) - 1);
    const oldLine = lines[idx] || '';
    const nextLine = oldLine.includes('[ ]') ? oldLine.replace('[ ]', '[x]') : oldLine.replace(/\[[xX]\]/, '[ ]');
    if (nextLine === oldLine) return;
    lines[idx] = nextLine;
    const next = lines.join('\n');
    setContent(next);
    setRawDirty(true);
    reparse(next);
    // Los archivos de user/ se abren como una vista/copia temporal. Un cambio
    // solo se vuelve persistente al pulsar "Guardar en Notas", que lo importa
    // a SQLite; nunca escribimos silenciosamente sobre el archivo original.
  }

  async function crearFaltante(target) {
    Toast.show(`El archivo “${posixBasename(target)}” no existe. Créalo explícitamente desde Archivos.`, 'warning');
  }

  function handleContentClick(e) {
    const img = e.target.closest('img.markdown-img');
    if (img) { Lightbox.open({ src: img.src, alt: img.alt }); return; }
    const actionEl = e.target.closest('[data-md-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.mdAction;
    if (action === 'toggle-task') { toggleTask(actionEl.dataset.mdLine); return; }
    if (action === 'jump-heading') { scrollToHeading(actionEl.dataset.mdHeadingId); return; }
    if (action === 'open-link') {
      const target = actionEl.dataset.mdTarget;
      const href = actionEl.dataset.mdHref;
      if (target) { openItem(target); if (actionEl.dataset.mdHeadingId) scrollToHeading(actionEl.dataset.mdHeadingId, 300); return; }
      if (href) {
        const resolved = resolveMarkdownHref(href, activePath, makeFileIndex(corpus.files));
        if (resolved.kind === 'note') openItem(resolved.uri);
        else if (resolved.kind === 'missing') crearFaltante(resolved.target || href);
        else if (resolved.kind === 'external') window.open(href, '_blank', 'noopener,noreferrer');
        else if (resolved.kind === 'anchor') scrollToHeading(actionEl.dataset.mdHeadingId || '');
      }
    }
  }

  function handleGraphClick(e) {
    const el = e.target.closest('[data-md-action="open-node"]');
    if (!el) return;
    const nodes = mode === 'doc' ? (docGraph.nodes || []) : (workspaceGraph.nodes || []);
    const node = nodes.find(n => n.id === el.dataset.mdId) || selectedNode;
    setSelectedNode(node);
    if (!node) return;
    if (node.missingTarget) { crearFaltante(node.missingTarget); return; }
    if (node.uri || node.path) {
      openItem(node.uri || node.path);
      if (node.type === 'heading' && node.slug) setTimeout(() => scrollToHeading(`md-heading-${node.slug}`), 120);
    }
  }

  function scrollToHeading(id, delay = 0) {
    if (!id) return;
    setTimeout(() => {
      const host = document.getElementById('notes-explorer-scroll');
      host?.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ block: 'start' });
      setActiveHeading(id);
    }, delay);
  }

  function onReaderScroll(host) {
    if (!rendered?.headings?.length) return;
    const top = host.getBoundingClientRect().top;
    let current = rendered.headings[0]?.id;
    for (const h of rendered.headings) {
      const el = host.querySelector(`#${CSS.escape(h.id)}`);
      if (el && el.getBoundingClientRect().top - top <= 90) current = h.id;
    }
    setActiveHeading(current);
  }

  // .mdr-reader-scroll ya no scrollea por si mismo -- .sp-doc-scroll (fuera
  // de este componente) es el unico contenedor scrolleable, asi que el
  // listener va ahi.
  useEffect(() => {
    if (mode !== 'read') return;
    const scroller = document.querySelector('.sp-doc-scroll');
    if (!scroller) return;
    const handler = () => onReaderScroll(scroller);
    scroller.addEventListener('scroll', handler, { passive: true });
    return () => scroller.removeEventListener('scroll', handler);
  }, [mode, rendered]);

  function onQuickSearchKeyDown(e) { if (e.key === 'Enter') setMode('search'); }

  const stats = statsForGraph(workspaceGraph);
  const isVirtualActive = isVirtualPath(activePath);

  return html`
    <section class="" data-float-bounds>
      <${Portal} target=${toolbarSlotId}>
        <div class="">
          <${AutoFitChips} scroll class="" title="Modo de vista">
            ${MODE_TABS.map(item => html`<${Chip} key=${item.id} active=${mode === item.id} onClick=${() => setMode(item.id)}>${item.label}<//>`)}
          <//>
          <div class="">
            <${Input} class="" placeholder=${mode === 'workspace' ? 'Filtrar grafo...' : 'Buscar...'} value=${query} onInput=${e => setQuery(e.target.value)} onKeyDown=${onQuickSearchKeyDown} />
          </div>
          ${!isVirtualActive && activePath && html`<${Button} icon="folder" iconOnly onClick=${() => abrirEnExplorador(activePath || root)} title="Abrir en el explorador del sistema" />`}
          <${Button} iconOnly onClick=${() => onFilesChanged?.()} title="Refrescar">↻<//>
          ${mode === 'workspace' && html`<${Button} iconOnly title="Filtros" onClick=${() => setPanelOpen(true)}>⚙<//>`}
        </div>
      <//>

      ${panelOpen && html`
        <div class="mdr-overlay" onClick=${() => setPanelOpen(false)}></div>
        <aside class="mdr-drawer">
          <div class="mdr-drawer-head"><strong>Filtros</strong><${Button} iconOnly title="Cerrar" onClick=${() => setPanelOpen(false)}>×<//></div>
          <div class="mdr-drawer-body">
            ${mode === 'workspace' && html`
              <${PanelSection} title="Grafo">
                <div class="mdr-stat-grid">
                  <${Stat} label="archivos" value=${stats.files} />
                  <${Stat} label="tareas" value=${stats.tasks} />
                  <${Stat} label="faltantes" value=${stats.missing} />
                </div>
                <div class="mdr-wrap">
                  ${Object.keys(DEFAULT_FILTERS).map(key => html`<${Chip} active=${filters[key]} onClick=${() => setFilters(f => ({ ...f, [key]: !f[key] }))}>${FILTER_LABELS[key] || key}</${Chip}>`)}
                </div>
              </${PanelSection}>
            `}
          </div>
        </aside>
      `}

      ${mode === 'read' && rendered && html`
        <div id="notes-explorer-scroll" class="" onClick=${handleContentClick}>
            <article class="">
              ${!isVirtualActive && editMode && html`
                <textarea class="mdr-editor" rows="22" value=${content} onInput=${e => { setContent(e.target.value); setRawDirty(true); }}></textarea>
              `}
              ${content.trim()
                ? html`<div class="markdown-body" dangerouslySetInnerHTML=${{ __html: rendered.html }} />`
                : html`<${Empty} title="Nota vacía">Esta nota no tiene contenido todavía.</${Empty}>`}
              <div class="mdr-reader-actions">
                ${isVirtualActive
                  ? html`<${Button} size="sm" onClick=${() => onOpenPage?.(virtualPathToPageId(activePath), { surface: 'blocks' })}>Editar en bloques<//>`
                  : html`
                    <${Chip}>Modo visión · user/</${Chip}>
                    <${Button} size="sm" onClick=${() => setEditMode(v => !v)}>${editMode ? 'Ocultar borrador' : 'Editar una copia'}<//>
                    <${Button} size="sm" variant="primary" onClick=${guardarEnNotas} title="Importa esta copia a tu cuenta en SQLite. El archivo original no se modifica.">Guardar en Notas<//>
                  `}
              </div>
            </article>
        </div>
      `}

      ${mode === 'read' && !rendered && html`<div class="mdr-empty-stage"><${Empty} title="Sin documento abierto">Elegí una nota o archivo del panel.</${Empty}></div>`}

      ${mode === 'doc' && rendered && html`
        <div class=${clsx('mdr-graph-layout', !sidePanelOpen && 'is-panel-collapsed')}>
          <div class="mdr-graph-canvas" onClick=${handleGraphClick} dangerouslySetInnerHTML=${{ __html: renderGraphHtml(docGraph, { width: 900, height: 620 }) }} />
          <aside class=${clsx('mdr-graph-detail', !sidePanelOpen && 'is-hidden')}>
            <div class="mdr-graph-detail-head"><strong>Detalle</strong><${Button} iconOnly title="Ocultar" onClick=${() => setSidePanelOpen(false)}>›<//></div>
            <div dangerouslySetInnerHTML=${{ __html: renderGraphDetails(docGraph, selectedNode?.id) }} />
          </aside>
        </div>
      `}
      ${mode === 'doc' && !rendered && html`<div class="mdr-empty-stage"><${GraphMapEmptyState} /></div>`}

      ${mode === 'workspace' && html`
        <div class=${clsx('mdr-graph-layout', !sidePanelOpen && 'is-panel-collapsed')}>
          <div class="mdr-graph-canvas" onClick=${handleGraphClick} dangerouslySetInnerHTML=${{ __html: renderGraphHtml(filteredWorkspaceGraph, { width: 980, height: 640 }) }} />
          <aside class=${clsx('mdr-graph-detail', !sidePanelOpen && 'is-hidden')}>
            <div class="mdr-graph-detail-head"><strong>Detalle</strong><${Button} iconOnly title="Ocultar" onClick=${() => setSidePanelOpen(false)}>›<//></div>
            <div dangerouslySetInnerHTML=${{ __html: renderGraphDetails(filteredWorkspaceGraph, selectedNode?.id) }} />
          </aside>
        </div>
      `}

      ${mode === 'tasks' && html`
        <div class="mdr-list-view">
          <div class="mdr-list-head"><div><strong>Tareas</strong><small>${formatNumber(taskList.length)} detectadas</small></div></div>
          ${taskList.length === 0 && html`<${TasksEmptyState} />`}
          ${taskList.map(task => html`
            <button type="button" class=${clsx('mdr-result-row', task.type === 'task-done' && 'is-done')} onClick=${() => { openItem(task.path); setMode('read'); }}>
              <span class="mdr-task-box">${task.type === 'task-done' ? '✓' : ''}</span>
              <span><strong>${task.label}</strong><small>${relativeToRoot(task.path, root)}${task.line ? `:${task.line}` : ''}</small></span>
            </button>
          `)}
        </div>
      `}

      ${mode === 'search' && html`
        <div class="mdr-list-view">
          <div class="mdr-list-head"><div><strong>Resultados</strong><small>${query ? `${formatNumber(searchResults.length)} coincidencias` : 'Búsqueda vacía'}</small></div></div>
          ${searchResults.length === 0 && html`<${Empty} title=${query ? 'Sin resultados' : 'Buscar'}>${query ? 'No hay coincidencias.' : 'Sin término activo.'}</${Empty}>`}
          ${searchResults.map(node => html`
            <button type="button" class="mdr-result-row" onClick=${() => {
              setSelectedNode(node);
              if (node.uri || node.path) { openItem(node.uri || node.path); setMode('read'); if (node.type === 'heading' && node.slug) setTimeout(() => scrollToHeading(`md-heading-${node.slug}`), 180); }
              else setMode('workspace');
            }}>
              <span class="mdr-type-chip">${FILTER_LABELS[node.type] || node.type}</span>
              <span><strong>${node.label}</strong><small>${node.detail || relativeToRoot(node.path, root) || ''}</small></span>
            </button>
          `)}
        </div>
      `}
    </section>
  `;
}

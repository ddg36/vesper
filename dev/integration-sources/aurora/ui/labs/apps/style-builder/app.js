const root = document.getElementById('root');
if (!root) throw new Error('UI Studio requiere #root');

// Componentes reales (basics/) usan import/export de módulo -- inválido
// dentro de un `new Function(...)` (no es un scope de módulo). Las deps ya
// llegan inyectadas vía AuroraComponents (names/values), así que alcanza con
// borrar la línea de import. entryName es el fallback si el archivo no
// define literalmente Component/View (caso de los componentes reales, que
// exportan su nombre semántico: Accordion, Button, etc).
function preparePreviewSource(js) {
  const withoutImports = js
    .replace(/^\s*import\s+[^;]+;\s*$/gm, '')
    // 'html' y 'preactHooks' ya llegan como parámetros de la factory -- esta
    // redeclaración (convención de módulo real, sin sentido acá) rompe con
    // "Identifier 'html' has already been declared".
    .replace(/^\s*(?:const|let|var)\s*\{\s*html\s*\}\s*=\s*globalThis\s*;\s*$/gm, '');
  const body = withoutImports.replace(/^(\s*)export\s+(function|const)\s/gm, '$1$2 ');
  const names = [...withoutImports.matchAll(/^\s*export\s+(?:function|const)\s+([A-Z][A-Za-z0-9_]*)/gm)].map(m => m[1]);
  let entryName = names[0] || null;
  // Descubrimiento estructural, no posicional: un export usado como tag JSX
  // (<${Nombre}) por OTRO export del mismo archivo es una pieza interna
  // (AccordionItem, AccordionTrigger...), nunca la raíz a previsualizar. El
  // que nadie usa así es la raíz -- da igual el orden en que estén escritos,
  // cuántos haya, o si se agregan/sacan piezas: se recalcula solo en cada
  // edición sobre el código tal cual está en ese momento.
  if (names.length > 1) {
    const roots = names.filter(n => !new RegExp(`<\\$\\{\\s*${n}\\b`).test(withoutImports));
    if (roots.length === 1) entryName = roots[0];
  }
  return { body, entryName };
}

// Resuelve de verdad (import() real, no texto pelado) cualquier dependencia
// que un archivo de basics/ importe de OTRO archivo de basics/ (Icon,
// hooks propios, Button propio...). Estos ganan por sobre la inyección vieja
// de AuroraComponents -- el código viejo se va a borrar, basics/ no puede
// depender de que siga vivo.
function basicsImportsByPath(js) {
  // path -> Set de specifiers tal como se importaron ("X" o "X as Y") --
  // hace falta el alias real: inyectar solo el nombre ORIGINAL del módulo
  // rompe cualquier import con `as` (ej: DropdownMenuItem as ContextMenuItem).
  const importsByPath = new Map();
  const re = /^\s*import\s*\{([^}]+)\}\s*from\s*['"](\/ui\/components\/basics\/[^'"]+)['"]\s*;?\s*$/gm;
  let m;
  while ((m = re.exec(js))) {
    const path = m[2];
    const specifiers = m[1].split(',').map(s => s.trim()).filter(Boolean);
    if (!importsByPath.has(path)) importsByPath.set(path, []);
    importsByPath.get(path).push(...specifiers);
  }
  return importsByPath;
}

async function resolveBasicsOverrides(js) {
  const importsByPath = basicsImportsByPath(js);
  const names = [];
  const values = [];
  for (const [path, specifiers] of importsByPath) {
    try {
      const mod = await import(/* webpackIgnore: true */ path + (path.includes('?') ? '&' : '?') + 'v=' + Date.now());
      for (const spec of specifiers) {
        const asMatch = spec.match(/^(\S+)\s+as\s+(\S+)$/);
        const original = asMatch ? asMatch[1] : spec;
        const local = asMatch ? asMatch[2] : spec;
        if (original in mod) { names.push(local); values.push(mod[original]); }
      }
    } catch (_) { /* si falla, sigue con lo que haya -- no tumba todo el preview */ }
  }
  return { names, values };
}

// Mismo criterio que resolveBasicsOverrides para el CSS: cada carpeta de
// basics/ importada trae su propio <slug>.css (convención real en todo
// basics/, ej. dropdown-menu/dropdown-menu.css). Sin esto, un componente
// que compone otro (Breadcrumb + DropdownMenu) se ve sin estilos en el
// preview aunque el JS sí resuelva.
//
// Deliberadamente SEPARADA de resolveBasicsOverrides y NUNCA se espera
// (await) antes de renderizar: agregarla al camino awaited alargaba la
// ventana entre "llegó un source nuevo" y el preact.render() real, y dos
// renderSource() consecutivos (algo normal mientras el usuario edita)
// terminaban compitiendo por el mismo contenedor -- Preact tiraba
// "Failed to execute 'insertBefore' on 'Node'" porque el segundo render
// pisaba al primero a mitad de camino. El CSS no toca el árbol de Preact,
// así que puede llegar tarde sin romper nada.
async function fetchBasicsCss(js) {
  const importsByPath = basicsImportsByPath(js);
  const cssPaths = new Set();
  for (const path of importsByPath.keys()) {
    const folderMatch = path.match(/^\/ui\/components\/basics\/([^/]+)\//);
    if (folderMatch && folderMatch[1] !== '_shared') {
      cssPaths.add(`/ui/components/basics/${folderMatch[1]}/${folderMatch[1]}.css`);
    }
  }
  const cssChunks = await Promise.all([...cssPaths].map(async url => {
    try {
      const res = await fetch(`${url}?v=${Date.now()}`, { cache: 'no-store' });
      return res.ok ? await res.text() : '';
    } catch (_) { return ''; }
  }));
  return cssChunks.filter(Boolean).join('\n\n');
}

async function bootComponentPreview() {
  document.documentElement.dataset.auroraLab = 'component-preview';
  document.title = 'Component Preview — Aurora Lab';

  if (!globalThis.preact || !globalThis.htm || !globalThis.preactHooks) {
    throw new Error('Preview runtime incompleto: faltan Preact / HTM / hooks.');
  }

  globalThis.html = globalThis.htm.bind(globalThis.preact.h);
  const html = globalThis.html;
  const hooks = globalThis.preactHooks;
  const AuroraComponents = await import('/ui/components/index.js');
  const names = Object.keys(AuroraComponents);
  const values = Object.values(AuroraComponents);

  root.replaceChildren();
  root.style.minHeight = '100vh';
  // reset.css global mete overflow:hidden + altura fija en <body> (para que
  // el resto de la app no scrollee). Acá adentro del iframe de preview es
  // justo lo contrario: el contenido de un componente/demo puede ser más
  // alto que la ventana y tiene que poder scrollear.
  document.documentElement.style.overflow = 'auto';
  document.body.style.overflow = 'auto';
  document.body.style.height = 'auto';

  const app = document.createElement('div');
  app.id = 'component-preview-root';
  app.style.minHeight = '100vh';
  const errorBox = document.createElement('pre');
  errorBox.id = 'component-preview-error';
  errorBox.style.cssText = 'display:block;margin:0;padding:12px;white-space:pre-wrap;color:#d44;font:12px/1.45 ui-monospace,monospace;';
  root.append(app, errorBox);

  const styleEl = document.createElement('style');
  styleEl.dataset.componentLab = 'true';
  document.head.append(styleEl);

  let inspectorRecords = new Map();
  let inspectorSource = {};
  let inspectorSnapshot = [];
  let inspectorRefreshTimer = null;
  let inspectorRenderGeneration = 0;

  // Picker de posición del footer del Studio (ver live-code.js): el flip de
  // FloatingPanel (dropdown-menu, flyout-menu) calcula contra el window de
  // ESTE iframe, no contra el Studio -- así que mover el trigger acá adentro
  // es lo único que sirve para probarlo cerca de cada borde. El botón del
  // footer vive afuera y le manda la posición por postMessage
  // (AURORA_COMPONENT_LAB_ANCHOR); acá sólo se envuelve el último
  // RootComponent montado en un wrapper flex y se re-renderiza.
  let previewAnchor = null;
  let lastRootComponent = null;
  let lastDemoProps = null;
  // Ancla el LADO que coincide con la posición elegida usando right/bottom
  // de CSS en vez de top/left calculados con JS -- así el navegador
  // mantiene esa esquina pegada al borde SIEMPRE, sin importar cómo cambie
  // el alto/ancho de la caja después (expandir un item del Accordion, por
  // ejemplo). Medir una vez con JS (lo que había antes) se despegaba del
  // borde en cuanto el contenido cambiaba de tamaño, porque esa medición
  // quedaba vieja. right/bottom es estable por construcción: no hay nada
  // que recalcular.
  //
  // SIN overflow/max-height acá a propósito: un DropdownMenuContent sin
  // portal se posiciona position:absolute relativo a SU trigger, que vive
  // adentro de esta caja -- cualquier overflow:auto acá se lo recorta en
  // cuanto necesita salirse de estos ~360px (justo lo que rompía el
  // dropdown-menu anclado cerca del borde derecho, donde sobra poco
  // margen). Un contenido gigante SÍ puede salirse del viewport por el lado
  // opuesto al anclado -- aceptable, es mejor que romper cualquier popover.
  function AnchorStage({ anchor, children }) {
    const margin = 16;
    const [v, h] = anchor === 'center' ? ['center', 'center'] : anchor.split('-');
    const vertical = v === 'top' ? `top:${margin}px;`
      : v === 'bottom' ? `bottom:${margin}px;`
      : `top:50%;`;
    const horizontal = h === 'left' ? `left:${margin}px;`
      : h === 'right' ? `right:${margin}px;`
      : `left:50%;`;
    const tx = h === 'center' ? '-50%' : '0';
    const ty = v === 'center' ? '-50%' : '0';
    const transform = (tx !== '0' || ty !== '0') ? `transform:translate(${tx},${ty});` : '';
    const style = `position:fixed;${vertical}${horizontal}${transform}max-width:calc(100vw - ${margin * 2}px);`;
    return html`<div style=${style}>${children}</div>`;
  }
  function mountRoot(RootComponent, demoProps) {
    lastRootComponent = RootComponent;
    lastDemoProps = demoProps;
    // Sin anchor: nada de wrapper -- flujo normal de bloque, igual que antes
    // de este picker.
    if (!previewAnchor) {
      globalThis.preact.render(html`<${RootComponent} ...${demoProps} />`, app);
      return;
    }
    // Con anchor: mismo patrón que usa shadcn/ui de verdad en sus propias
    // demos (w-full max-w-sm en la raíz de cada Card/Tabs/etc, ver
    // conversación) -- un ancho fijo consistente, no "lo que sobre del
    // contenido". Sin esto, un componente sin width propio (Accordion) pasa
    // de "llenar el disponible" a "achicarse exacto al texto".
    //
    // flex column + align-items acá (no text-align: probado y NO alcanza --
    // text-align sólo repostiona contenido inline/inline-block, y la
    // mayoría de los Demo() devuelven un <div> block plano -- ej. el root
    // del Demo de Select es <div style="max-width:220px">, texto-align en
    // el ancestro no le hace nada, se queda pegado a la izquierda sin
    // importar el anchor). align-items sí resuelve ambos casos: un hijo con
    // su PROPIO width:100% (Accordion) lo ignora -- CSS deja que el ancho
    // explícito del hijo gane sobre align-items -- así que sigue llenando
    // los 360px como antes; un hijo sin width propio (max-width nomás, o
    // ninguno) se achica a su contenido y se pega al lado que corresponda.
    const [, h] = previewAnchor === 'center' ? ['center', 'center'] : previewAnchor.split('-');
    const alignItems = h === 'left' ? 'flex-start' : h === 'right' ? 'flex-end' : 'center';
    globalThis.preact.render(
      html`<${AnchorStage} anchor=${previewAnchor}><div style="display:flex;flex-direction:column;align-items:${alignItems};width:min(360px, calc(100vw - 32px));"><${RootComponent} ...${demoProps} /></div><//>`,
      app,
    );
  }
  function reapplyAnchor(anchor) {
    previewAnchor = anchor;
    if (lastRootComponent) mountRoot(lastRootComponent, lastDemoProps);
  }
  const inspectedFrameDocuments = new WeakSet();
  // ID por identidad de nodo DOM, no por posición: sobrevive a reorder/reparent
  // mientras el elemento siga siendo el mismo objeto vivo (Preact no lo destruyó).
  const stableIds = new WeakMap();
  let stableIdCounter = 0;
  function stableIdFor(element, prefix) {
    let id = stableIds.get(element);
    if (!id) {
      id = `${prefix}-${(++stableIdCounter).toString(36)}`;
      stableIds.set(element, id);
    }
    return id;
  }
  const originalElementTranslate = new WeakMap();
  const originalElementStack = new WeakMap();
  let highlightedId = '';
  let highlightEditable = false;
  // 'select' (default): el click intercepta para elegir/mover capas -- el
  // comportamiento de siempre. 'interact': el click pasa tal cual al
  // componente real (probar botones, links). Antes esto no era un modo
  // explícito: el listener de click de más abajo SIEMPRE interceptaba
  // (preventDefault + stopPropagation en captura), así que la preview nunca
  // se sentía "real" -- no había forma de solo usarla.
  let interactionMode = 'select';
  let highlightTimer = null;
  const highlight = document.createElement('div');
  highlight.className = 'lc-preview-component-highlight';
  highlight.hidden = true;
  highlight.tabIndex = -1;
  const highlightLabel = document.createElement('span');
  highlight.append(highlightLabel);
  const layoutGrid = document.createElement('div');
  layoutGrid.className = 'lc-preview-layout-grid';
  layoutGrid.hidden = true;
  // Overlay de reparent: mientras se arrastra una capa SIN componente propio,
  // marca en vivo qué contenedor la va a recibir si soltás ahí. Sólo pintura
  // (pointer-events:none) -- el contenedor real se mueve recién al soltar.
  const dropHighlight = document.createElement('div');
  dropHighlight.className = 'lc-preview-drop-highlight';
  dropHighlight.hidden = true;
  const dropHighlightLabel = document.createElement('span');
  dropHighlight.append(dropHighlightLabel);
  root.append(layoutGrid, dropHighlight, highlight);

  function vnodeRoots(doc) {
    return [doc.getElementById('component-preview-root'), doc.getElementById('root')]
      .filter((node, index, list) => node?.__k && list.indexOf(node) === index)
      .map(node => node.__k);
  }

  function elementLabel(element) {
    const explicit = element.getAttribute?.('aria-label') || element.getAttribute?.('title')
      || element.getAttribute?.('placeholder') || element.getAttribute?.('name');
    if (explicit) return String(explicit).trim().slice(0, 90);
    const text = String(element.textContent || '').replace(/\s+/g, ' ').trim();
    return text.slice(0, 90) || element.tagName?.toLowerCase?.() || 'elemento';
  }

  function normalizeOffset(value) {
    const limit = number => Math.max(-5000, Math.min(5000, Number(number) || 0));
    const percent = number => Math.round(Math.max(-100, Math.min(100, Number(number) || 0)) * 10000) / 10000;
    return {
      x: Math.round(limit(value?.x)), y: Math.round(limit(value?.y)),
      ...(Number.isFinite(Number(value?.xPct)) ? { xPct: percent(value.xPct) } : {}),
      ...(Number.isFinite(Number(value?.yPct)) ? { yPct: percent(value.yPct) } : {}),
    };
  }

  function layoutScopeForWidth(width = window.innerWidth) {
    if (width < 480) return 'mobile';
    if (width < 1024) return 'tablet';
    if (width < 1400) return 'laptop';
    return 'desktop';
  }

  function currentLayoutScope(view = window) {
    const explicit = inspectorSource?.layoutScope;
    return ['base', 'mobile', 'tablet', 'laptop', 'desktop'].includes(explicit)
      ? explicit : layoutScopeForWidth(view.innerWidth);
  }

  function scopedOffset(value, scope = currentLayoutScope()) {
    if (!value || typeof value !== 'object') return normalizeOffset(null);
    return normalizeOffset(value[scope] || value.base || value);
  }

  function layoutOffsets() {
    const value = inspectorSource?.layoutOverrides;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function layoutMode() {
    return inspectorSource?.layoutMode === 'free' ? 'free' : 'snap';
  }

  function layerStackOrder() {
    const value = inspectorSource?.layerOrder;
    return Array.isArray(value) ? value.map(id => String(id || '')).filter(Boolean).slice(0, 600) : [];
  }

  function constrainOffset(value) {
    const offset = normalizeOffset(value);
    if (layoutMode() === 'free') return offset;
    return { x: Math.round(offset.x / 8) * 8, y: Math.round(offset.y / 8) * 8 };
  }

  function applyRecordOffset(record, value) {
    if (!record?.element) return;
    const view = record.element.ownerDocument?.defaultView || window;
    const requested = scopedOffset(value, currentLayoutScope(view));
    let offset = {
      ...requested,
      x: Number.isFinite(requested.xPct) ? Math.round(view.innerWidth * requested.xPct / 100) : requested.x,
      y: Number.isFinite(requested.yPct) ? Math.round(view.innerHeight * requested.yPct / 100) : requested.y,
    };
    if (!originalElementTranslate.has(record.element)) {
      originalElementTranslate.set(record.element, record.element.style.translate || '');
    }
    const hasRequestedOffset = Boolean(requested.x || requested.y || requested.xPct || requested.yPct);
    if (!hasRequestedOffset) {
      record.element.style.translate = originalElementTranslate.get(record.element) || '';
      delete record.element.dataset.auroraStudioMoved;
      record.offset = { x: 0, y: 0 };
      return;
    }
    const current = record.offset || { x: 0, y: 0 };
    const rect = record.element.getBoundingClientRect();
    const original = {
      left: rect.left - current.x, top: rect.top - current.y,
      right: rect.right - current.x, bottom: rect.bottom - current.y,
    };
    const margin = 4;
    if (rect.width < view.innerWidth - margin * 2) {
      offset.x = Math.round(Math.max(margin - original.left, Math.min(view.innerWidth - margin - original.right, offset.x)));
    }
    if (rect.height < view.innerHeight - margin * 2) {
      offset.y = Math.round(Math.max(margin - original.top, Math.min(view.innerHeight - margin - original.bottom, offset.y)));
    }
    if (offset.x || offset.y) {
      record.element.style.translate = `${offset.x}px ${offset.y}px`;
      record.element.dataset.auroraStudioMoved = 'true';
    } else {
      record.element.style.translate = originalElementTranslate.get(record.element) || '';
      delete record.element.dataset.auroraStudioMoved;
    }
    record.offset = offset;
  }

  function applyRecordStack(record, orderIndex, orderSize) {
    if (!record?.element) return;
    if (!originalElementStack.has(record.element)) {
      originalElementStack.set(record.element, {
        position: record.element.style.position || '',
        zIndex: record.element.style.zIndex || '',
      });
    }
    const rank = orderIndex.get(record.id);
    if (rank !== undefined) {
      const computed = record.element.ownerDocument?.defaultView?.getComputedStyle?.(record.element);
      if (computed?.position === 'static') record.element.style.position = 'relative';
      record.element.style.zIndex = String(Math.max(1, orderSize - rank));
      record.element.dataset.auroraStudioStacked = 'true';
      record.stack = orderSize - rank;
    } else {
      const original = originalElementStack.get(record.element);
      record.element.style.position = original?.position || '';
      record.element.style.zIndex = original?.zIndex || '';
      delete record.element.dataset.auroraStudioStacked;
      record.stack = null;
    }
  }

  function applyLayoutOffset(instanceId, value, notify = false) {
    const id = String(instanceId || '');
    if (!id) return;
    const record = inspectorRecords.get(id);
    const view = record?.element?.ownerDocument?.defaultView || window;
    const scope = currentLayoutScope(view);
    const rawOffset = normalizeOffset(value);
    const offset = {
      ...rawOffset,
      xPct: Math.round((rawOffset.x / Math.max(1, view.innerWidth)) * 1000000) / 10000,
      yPct: Math.round((rawOffset.y / Math.max(1, view.innerHeight)) * 1000000) / 10000,
    };
    const next = { ...layoutOffsets() };
    const scopes = { ...(next[id] || {}) };
    if (offset.x || offset.y) scopes[scope] = offset;
    else delete scopes[scope];
    if (Object.keys(scopes).length) next[id] = scopes;
    else delete next[id];
    inspectorSource = { ...inspectorSource, layoutOverrides: next };
    if (record) applyRecordOffset(record, scopes);
    updateHighlight();
    if (notify) window.parent?.postMessage({
      type: 'AURORA_COMPONENT_LAB_LAYOUT_CHANGE',
      instanceId: id,
      offset,
      scope,
    }, '*');
  }

  function inspectComponents(source = {}) {
    const allowed = new Set((source.componentMap || []).map(item => String(item?.name || '')).filter(Boolean));
    const records = [];
    const seenVnodes = new Set();
    const seenDocuments = new Set();

    function inspectDocument(doc, frameChain = [], framePath = []) {
      if (!doc || seenDocuments.has(doc)) return;
      seenDocuments.add(doc);
      if (doc !== document && doc.documentElement && !inspectedFrameDocuments.has(doc)) {
        inspectedFrameDocuments.add(doc);
        const frameObserver = new MutationObserver(() => scheduleInspector(null, 90, false));
        frameObserver.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
      }

      function walk(vnode, parentId = null, depth = 0) {
        if (!vnode || typeof vnode !== 'object' || seenVnodes.has(vnode) || depth > 80) return;
        seenVnodes.add(vnode);
        let nextParent = parentId;
        if (typeof vnode.type === 'function') {
          const name = String(vnode.type.displayName || vnode.type.name || 'Componente');
          const element = vnode.__c?.base || vnode.__e;
          if (element?.nodeType === 1 && name !== 'b' && name !== 'View' && (!allowed.size || allowed.has(name))) {
            const id = stableIdFor(element, name);
            const getRect = () => {
              let left = 0; let top = 0;
              for (const frame of frameChain) {
                const rect = frame.getBoundingClientRect();
                left += rect.left; top += rect.top;
              }
              const rect = element.getBoundingClientRect();
              return { left: left + rect.left, top: top + rect.top, width: rect.width, height: rect.height };
            };
            records.push({
              id, name, parentId, depth, element, getRect, kind: 'component', component: name,
              label: elementLabel(element),
              tag: String(element.tagName || '').toLowerCase(),
              framePath: [...framePath],
            });
            nextParent = id;
          }
        }
        const children = vnode.__k;
        if (Array.isArray(children)) children.forEach(child => walk(child, nextParent, depth + 1));
        else walk(children, nextParent, depth + 1);
      }

      vnodeRoots(doc).forEach(vnode => walk(vnode));
      [...doc.querySelectorAll('iframe')].forEach((frame, index) => {
        try {
          if (frame.contentDocument?.readyState) {
            bindClickCapture(frame.contentDocument);
            inspectDocument(frame.contentDocument, [...frameChain, frame], [...framePath, index]);
          }
          if (!frame.dataset.auroraInspectorBound) {
            frame.dataset.auroraInspectorBound = '1';
            frame.addEventListener('load', () => scheduleInspector(null, 120));
          }
        } catch (_) {}
      });
    }

    inspectDocument(document);
    const componentRecords = [...records];
    const orderedRecords = [];
    const emittedComponents = new Set();
    const excludedTags = new Set(['script', 'style', 'link', 'meta', 'noscript', 'path', 'g', 'circle', 'rect', 'line', 'polyline', 'polygon', 'defs', 'mask', 'stop']);

    function domLayerLabel(element) {
      const explicit = element.getAttribute?.('aria-label') || element.getAttribute?.('title')
        || element.getAttribute?.('placeholder') || element.getAttribute?.('alt');
      if (explicit) return String(explicit).trim().slice(0, 90);
      const directText = [...element.childNodes]
        .filter(node => node.nodeType === Node.TEXT_NODE)
        .map(node => node.textContent || '').join(' ').replace(/\s+/g, ' ').trim();
      if (directText) return directText.slice(0, 90);
      const classHint = String(element.className || '').split(/\s+/).find(Boolean);
      return classHint ? `${element.tagName.toLowerCase()}.${classHint}` : element.tagName.toLowerCase();
    }

    function visibleLayerElement(element, doc) {
      const tag = String(element?.tagName || '').toLowerCase();
      if (!tag || excludedTags.has(tag) || element.hidden) return false;
      if (element === doc.documentElement || element === doc.body || element.id === 'root' || element.id === 'component-preview-root') return false;
      if (element === highlight || element === layoutGrid || element === errorBox) return false;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const computed = doc.defaultView?.getComputedStyle?.(element);
      return computed?.display !== 'none' && computed?.visibility !== 'hidden';
    }

    function buildDocumentLayers(doc, frameChain = [], framePath = [], parentLayerId = null, inheritedComponent = '') {
      if (!doc) return;
      const roots = [doc.getElementById('component-preview-root'), doc.getElementById('root')].filter(Boolean);
      const root = roots[0];
      if (!root) return;
      const componentsByElement = new Map();
      componentRecords.filter(record => record.element?.ownerDocument === doc).forEach(record => {
        const entries = componentsByElement.get(record.element) || [];
        entries.push(record);
        componentsByElement.set(record.element, entries);
      });

      function walkElement(element, parentId, path, ownerComponent) {
        let nextParent = parentId;
        let nextOwner = ownerComponent;
        const componentEntries = componentsByElement.get(element) || [];
        componentEntries.forEach(record => {
          record.parentId = nextParent;
          record.depth = path.length;
          orderedRecords.push(record);
          emittedComponents.add(record.id);
          nextParent = record.id;
          nextOwner = record.name;
        });

        if (!componentEntries.length && visibleLayerElement(element, doc) && orderedRecords.length < 600) {
          const id = stableIdFor(element, 'Element');
          const getRect = () => {
            let left = 0; let top = 0;
            for (const frame of frameChain) {
              const rect = frame.getBoundingClientRect();
              left += rect.left; top += rect.top;
            }
            const rect = element.getBoundingClientRect();
            return { left: left + rect.left, top: top + rect.top, width: rect.width, height: rect.height };
          };
          const record = {
            id,
            name: element.tagName.toLowerCase(),
            parentId: nextParent,
            depth: path.length,
            element,
            getRect,
            kind: 'element',
            component: nextOwner || '',
            label: domLayerLabel(element),
            tag: element.tagName.toLowerCase(),
            framePath: [...framePath],
          };
          orderedRecords.push(record);
          nextParent = id;
        }

        if (element.tagName?.toLowerCase() === 'iframe') {
          try {
            if (element.contentDocument?.readyState) {
              bindClickCapture(element.contentDocument);
              const frameIndex = [...doc.querySelectorAll('iframe')].indexOf(element);
              buildDocumentLayers(element.contentDocument, [...frameChain, element], [...framePath, frameIndex], nextParent, nextOwner);
            }
          } catch (_) {}
          return;
        }
        if (element.namespaceURI === 'http://www.w3.org/2000/svg') return;
        [...element.children].forEach((child, index) => walkElement(child, nextParent, [...path, index], nextOwner));
      }

      [...root.children].forEach((child, index) => walkElement(child, parentLayerId, [index], inheritedComponent));
    }

    buildDocumentLayers(document);
    componentRecords.filter(record => !emittedComponents.has(record.id)).forEach(record => orderedRecords.push(record));
    inspectorRecords = new Map(orderedRecords.map(record => [record.id, record]));
    const stackOrder = layerStackOrder();
    const stackOrderIndex = new Map(stackOrder.map((id, index) => [id, index]));
    orderedRecords.forEach(record => {
      record.element.dataset.auroraStudioLayer = record.id;
      applyRecordOffset(record, layoutOffsets()[record.id]);
    });
    orderedRecords.forEach(record => applyRecordStack(record, stackOrderIndex, stackOrder.length));
    inspectorSnapshot = orderedRecords.slice(0, 600).map(({ element, getRect, ...record }) => ({ ...record, rect: getRect() }));
    document.documentElement.dataset.auroraInspectorCount = String(inspectorSnapshot.length);
    delete document.documentElement.dataset.auroraInspectorError;
    window.parent?.postMessage({
      type: 'AURORA_COMPONENT_LAB_INSPECTOR',
      instances: inspectorSnapshot,
    }, '*');
    if (highlightedId) updateHighlight();
    return inspectorSnapshot;
  }

  function scheduleInspector(source = null, delay = 0, replacePending = true) {
    if (source && typeof source === 'object') inspectorSource = source;
    if (inspectorRefreshTimer && !replacePending) return;
    clearTimeout(inspectorRefreshTimer);
    inspectorRefreshTimer = setTimeout(() => {
      inspectorRefreshTimer = null;
      requestAnimationFrame(() => {
        try { inspectComponents(inspectorSource); }
        catch (error) {
          document.documentElement.dataset.auroraInspectorError = error?.message || String(error);
          console.error('[UI Studio inspector]', error);
        }
      });
    }, delay);
  }

  function settleInspector(source, generation) {
    [250, 1000, 2500, 5000].forEach(delay => setTimeout(() => {
      if (generation !== inspectorRenderGeneration) return;
      try { inspectComponents(source); }
      catch (error) {
        document.documentElement.dataset.auroraInspectorError = error?.message || String(error);
        console.error('[UI Studio inspector]', error);
      }
    }, delay));
  }

  function updateHighlight() {
    const record = inspectorRecords.get(highlightedId);
    if (!record) { highlight.hidden = true; return; }
    const rect = record.getRect();
    highlight.hidden = false;
    highlight.style.left = `${rect.left}px`;
    highlight.style.top = `${rect.top}px`;
    highlight.style.width = `${Math.max(1, rect.width)}px`;
    highlight.style.height = `${Math.max(1, rect.height)}px`;
    highlightLabel.textContent = `${record.name} · ${record.label}`;
    highlight.classList.toggle('is-draggable', highlightEditable);
    highlight.tabIndex = highlightEditable ? 0 : -1;
    highlight.setAttribute('aria-label', highlightEditable
      ? `Mover ${record.name}: ${record.label}. Flechas para ajustar; Escape cancela el arrastre.`
      : `${record.name}: ${record.label}`);
  }

  // El grid de snap es la seña visual de "modo mover": debe verse apenas se
  // activa el toggle (interactionMode === 'select'), no recién al empezar a
  // arrastrar. Antes sólo se mostraba durante el pointerdown del drag, así
  // que apretar el botón Mover no hacía nada visible hasta tocar un elemento.
  function updateLayoutGridVisibility() {
    layoutGrid.hidden = !(interactionMode === 'select' && layoutMode() === 'snap');
  }

  function isDescendantOf(candidateId, ancestorId) {
    let parentId = inspectorRecords.get(candidateId)?.parentId;
    const seen = new Set();
    while (parentId && !seen.has(parentId)) {
      if (parentId === ancestorId) return true;
      seen.add(parentId);
      parentId = inspectorRecords.get(parentId)?.parentId;
    }
    return false;
  }

  function updateDropHighlight(targetId) {
    const record = targetId ? inspectorRecords.get(targetId) : null;
    if (!record) { dropHighlight.hidden = true; return; }
    const rect = record.getRect();
    dropHighlight.hidden = false;
    dropHighlight.style.left = `${rect.left}px`;
    dropHighlight.style.top = `${rect.top}px`;
    dropHighlight.style.width = `${Math.max(1, rect.width)}px`;
    dropHighlight.style.height = `${Math.max(1, rect.height)}px`;
    dropHighlightLabel.textContent = `Soltar en ${record.name} · ${record.label}`;
  }

  function selectInspectorInstance(id, editable = false) {
    highlightedId = String(id || '');
    // 'inspect' es selección pura: nunca arrastrable, sin importar lo que
    // haya calculado el padre (canMoveSelection). Defensa en profundidad --
    // el padre también manda editable=false en este modo, pero acá es
    // donde realmente se decide si el pointerdown de drag arranca o no.
    highlightEditable = Boolean(highlightedId && editable && interactionMode !== 'inspect');
    clearInterval(highlightTimer);
    highlightTimer = null;
    updateLayoutGridVisibility();
    if (!highlightedId) { highlight.hidden = true; return; }
    // Hover y foco sólo necesitan reposicionar el overlay. Reconstruir las
    // capas aquí recreaba las filas bajo el cursor y desestabilizaba el scroll.
    if (!inspectorRecords.has(highlightedId)) scheduleInspector(null, 0);
    updateHighlight();
    highlightTimer = setInterval(updateHighlight, 120);
  }

  highlight.addEventListener('pointerdown', event => {
    if (!highlightEditable || !highlightedId || event.button !== 0) return;
    const instanceId = highlightedId;
    const pointerId = event.pointerId;
    const record = inspectorRecords.get(instanceId);
    const start = record?.offset || scopedOffset(layoutOffsets()[instanceId]);
    const origin = { x: event.clientX, y: event.clientY };
    event.preventDefault();
    event.stopPropagation();
    try { highlight.setPointerCapture?.(pointerId); } catch (_) {}
    highlight.classList.add('is-dragging');
    updateLayoutGridVisibility();
    // Reparent en vivo: SOLO para capas kind='element' (nodos DOM genéricos)
    // -- mover un componente real completo (kind='component') de contenedor
    // toca su estructura fuente, no está listo todavía. record.component es
    // el nombre del componente ANCESTRO dueño (para mostrar contexto), casi
    // siempre viene poblado -- NO indica si esta capa es en sí un componente,
    // así que no debe formar parte de esta condición.
    const canReparent = record?.kind === 'element';
    let dropTargetId = '';
    const move = moveEvent => {
      if (moveEvent.pointerId !== pointerId) return;
      applyLayoutOffset(instanceId, constrainOffset({
        x: start.x + moveEvent.clientX - origin.x,
        y: start.y + moveEvent.clientY - origin.y,
      }));
      if (!canReparent) return;
      highlight.hidden = true; // no tapar lo que hay debajo del cursor
      const under = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
      highlight.hidden = false;
      const candidate = under?.closest?.('[data-aurora-studio-layer]');
      const candidateId = candidate?.dataset?.auroraStudioLayer || '';
      const valid = candidateId && candidateId !== instanceId && !isDescendantOf(candidateId, instanceId);
      dropTargetId = valid ? candidateId : '';
      updateDropHighlight(dropTargetId);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('keydown', cancelWithKeyboard, true);
      window.removeEventListener('blur', cancel);
      highlight.classList.remove('is-dragging');
      updateLayoutGridVisibility();
      dropHighlight.hidden = true;
      try { highlight.releasePointerCapture?.(pointerId); } catch (_) {}
    };
    const end = endEvent => {
      if (endEvent.pointerId !== pointerId) return;
      const finalDropTargetId = dropTargetId;
      cleanup();
      const dropRecord = finalDropTargetId ? inspectorRecords.get(finalDropTargetId) : null;
      const draggedRecord = inspectorRecords.get(instanceId);
      if (dropRecord?.element && draggedRecord?.element && dropRecord.element !== draggedRecord.element.parentElement) {
        // El nodo pasa a vivir en el flujo normal del nuevo padre: el offset
        // numérico (pensado para su posición vieja) ya no significa nada.
        const movedEl = draggedRecord.element;
        dropRecord.element.appendChild(movedEl);
        movedEl.style.translate = originalElementTranslate.get(movedEl) || '';
        delete movedEl.dataset.auroraStudioMoved;
        applyLayoutOffset(instanceId, { x: 0, y: 0 }, true);
        // El nuevo padre puede clipear o esconder lo que le cae adentro
        // (overflow:hidden, alto fijo, un layout que no espera hijos
        // extra) -- el nodo queda ahí de verdad, sólo invisible. Se avisa
        // en vez de fallar en silencio; visibleLayerElement además deja de
        // listarlo en Capas si esto pasa, así que sin este aviso parecería
        // que "desapareció".
        requestAnimationFrame(() => {
          const rect = movedEl.getBoundingClientRect();
          const view = movedEl.ownerDocument?.defaultView || window;
          const computed = view.getComputedStyle?.(movedEl);
          const zeroSize = rect.width <= 0 || rect.height <= 0;
          const cssHidden = computed?.display === 'none' || computed?.visibility === 'hidden';
          // overflow:hidden en un ancestro NO cambia el rect propio del
          // elemento (sigue "existiendo" en su tamaño natural), sólo deja
          // de pintarse -- por eso el chequeo de tamaño/display no alcanza.
          // elementFromPoint en su propio centro sí lo detecta: si ese punto
          // resuelve a otra cosa (el contenedor que lo clipea, u otro
          // elemento encima), es que no se está viendo de verdad.
          let clipped = false;
          if (!zeroSize && !cssHidden) {
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const hit = view.document.elementFromPoint(cx, cy);
            clipped = Boolean(hit) && hit !== movedEl && !movedEl.contains(hit);
          }
          const hiddenAfterMove = zeroSize || cssHidden || clipped;
          window.parent?.postMessage({
            type: 'AURORA_COMPONENT_LAB_REPARENTED',
            instanceId,
            newParentId: finalDropTargetId,
            hiddenAfterMove,
          }, '*');
        });
      } else {
        applyLayoutOffset(instanceId, inspectorRecords.get(instanceId)?.offset || { x: 0, y: 0 }, true);
      }
      scheduleInspector(null, 0);
    };
    const cancel = cancelEvent => {
      if (Number.isFinite(cancelEvent?.pointerId) && cancelEvent.pointerId !== pointerId) return;
      cleanup();
      applyLayoutOffset(instanceId, start);
      updateHighlight();
    };
    const cancelWithKeyboard = keyEvent => {
      if (keyEvent.key !== 'Escape') return;
      keyEvent.preventDefault();
      cancel(keyEvent);
    };
    // Escuchar en window evita perder el gesto cuando el propio overlay se
    // desplaza bajo el puntero o el navegador rechaza pointer capture.
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('keydown', cancelWithKeyboard, true);
    window.addEventListener('blur', cancel);
  });

  highlight.addEventListener('keydown', event => {
    if (!highlightEditable || !highlightedId) return;
    const deltas = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const record = inspectorRecords.get(highlightedId);
    const current = record?.offset || scopedOffset(layoutOffsets()[highlightedId]);
    const step = layoutMode() === 'snap' ? (event.shiftKey ? 32 : 8) : (event.shiftKey ? 10 : 1);
    applyLayoutOffset(highlightedId, {
      x: current.x + delta[0] * step,
      y: current.y + delta[1] * step,
    }, true);
  });

  // --- Edición visual de texto (v1: solo texto plano, sin hijos elementos) ---
  let textEditBox = null;

  function cancelTextEdit() {
    if (!textEditBox) return;
    textEditBox.remove();
    textEditBox = null;
    updateHighlight();
  }

  function commitTextEdit(oldText, rawNewText, tagName) {
    if (!textEditBox) return;
    const ta = textEditBox;
    textEditBox = null;
    ta.remove();
    updateHighlight();
    const newText = String(rawNewText || '');
    if (newText === oldText) return;
    window.parent?.postMessage({
      type: 'AURORA_COMPONENT_LAB_TEXT_EDIT',
      instanceId: highlightedId || '',
      tagName: String(tagName || ''),
      oldText: String(oldText || ''),
      newText,
    }, '*');
  }

  function startTextEdit() {
    if (!highlightedId) return;
    const record = inspectorRecords.get(highlightedId);
    if (!record || !record.element) return;
    const el = record.element;
    const childNodes = [...el.childNodes].filter(node => !(node.nodeType === 3 && !String(node.textContent || '').trim()));
    const textNodes = childNodes.filter(node => node.nodeType === 3);
    const elementChildren = childNodes.filter(node => node.nodeType === 1);
    if (elementChildren.length > 0 || textNodes.length !== 1) return;
    const originalText = String(textNodes[0].textContent || '');
    if (!originalText.trim()) return;
    const tagName = String(el.tagName || '').toLowerCase();
    cancelTextEdit();
    const rect = record.getRect();
    const ta = document.createElement('textarea');
    ta.value = originalText;
    ta.spellcheck = false;
    ta.style.cssText = 'position:fixed;left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + Math.max(140, rect.width + 20) + 'px;min-height:' + Math.max(34, rect.height + 6) + 'px;z-index:999999;padding:6px 8px;border:2px solid #a855f7;border-radius:6px;background:#0b0b0f;color:#f3f4f6;font:inherit;box-shadow:0 8px 24px rgba(0,0,0,.55);resize:both;outline:none;';
    ta.addEventListener('keydown', keyEvent => {
      if (keyEvent.key === 'Escape') { keyEvent.preventDefault(); cancelTextEdit(); }
      else if (keyEvent.key === 'Enter' && !keyEvent.shiftKey) { keyEvent.preventDefault(); commitTextEdit(originalText, ta.value, tagName); }
    });
    ta.addEventListener('blur', () => commitTextEdit(originalText, ta.value, tagName));
    document.body.appendChild(ta);
    textEditBox = ta;
    ta.focus();
    ta.select();
  }

  highlight.addEventListener('dblclick', event => {
    if (!highlightedId) return;
    event.preventDefault();
    event.stopPropagation();
    startTextEdit();
  });

  // Click en un elemento del preview → reporta la selección al padre (UI Studio).
  // El elemento lleva data-aurora-studio-layer con su instanceId (lo asigna
  // buildDocumentLayers). Con esto el panel Capas y el inspector quedan en
  // sincronía al clickear directo en la preview.
  // Registrado en `document` (el wrapper de Studio) Y en cada documento
  // anidado del mismo origen (la app real embebida) -- ver bindClickCapture
  // más abajo. Un listener puesto SOLO en el documento externo nunca ve los
  // clicks que ocurren físicamente adentro de un <iframe>: el navegador los
  // despacha dentro del árbol de ESE documento, no burbujean hacia el padre.
  // Por eso, con la app real adentro, el click pasaba de largo y activaba
  // el botón real sin importar el modo (Mover/Seleccionar) elegido.
  const boundClickDocuments = new WeakSet();
  function bindClickCapture(doc) {
    if (boundClickDocuments.has(doc)) return;
    boundClickDocuments.add(doc);
    doc.addEventListener('click', event => {
      if (interactionMode === 'interact') return;
      if (textEditBox) return;
      const el = event.target?.closest?.('[data-aurora-studio-layer]');
      if (!el) return;
      const instanceId = String(el.dataset.auroraStudioLayer || '');
      if (!instanceId) return;
      event.preventDefault();
      event.stopPropagation();
      window.parent?.postMessage({
        type: 'AURORA_COMPONENT_LAB_INSPECTOR_CLICK',
        instanceId,
      }, '*');
    }, true);
  }
  bindClickCapture(document);

  globalThis.__auroraComponentInspector = {
    refresh: () => inspectComponents(inspectorSource),
    snapshot: () => structuredClone(inspectorSnapshot),
    status: () => ({
      count: inspectorSnapshot.length,
      error: document.documentElement.dataset.auroraInspectorError || null,
      highlightedId: highlightedId || null,
      editable: highlightEditable,
      interactionMode,
      layoutOverrides: structuredClone(layoutOffsets()),
      layerOrder: structuredClone(layerStackOrder()),
    }),
  };

  const inspectorObserver = new MutationObserver(() => scheduleInspector(null, 90, false));
  inspectorObserver.observe(app, { childList: true, subtree: true, characterData: true });

  // Dos renderSource() casi simultáneos (normal mientras el usuario edita:
  // cada tecleo dispara uno) resuelven sus imports de basics/ (import()
  // real, asíncrono) en orden impredecible. Si el más viejo termina de
  // resolver DESPUÉS del más nuevo, su preact.render() de encima pisa al
  // que ya quedó montado y Preact tira "Failed to execute 'insertBefore'"
  // -- reconcilia contra un árbol que ya no coincide con el DOM real. Cada
  // llamada se numera; sólo la más nueva llega a tocar el DOM.
  let renderSeq = 0;

  function renderSource(source = {}) {
    const mySeq = ++renderSeq;
    try {
      errorBox.textContent = '';
      if (['interact', 'select', 'inspect'].includes(source.interactionMode)) interactionMode = source.interactionMode;
      updateLayoutGridVisibility();
      styleEl.textContent = String(source.css || '');

      // Compatibilidad: algunos artefactos de Pizarrón/iteraciones antiguas
      // guardaron SVG crudo en el campo JS/HTM. Eso no es JavaScript ejecutable,
      // pero sí es una superficie visual válida para Live Preview. Renderizarlo
      // directamente evita el blank preview por "Unexpected token <".
      const rawSource = String(source.js || '').trim().replace(/^<\?xml[^>]*>\s*/i, '');
      if (/^<svg(?:\s|>)/i.test(rawSource)) {
        const holder = document.createElement('div');
        holder.innerHTML = rawSource;
        const svg = holder.firstElementChild;
        if (!svg || svg.tagName?.toLowerCase() !== 'svg' || holder.children.length !== 1) {
          throw new Error('SVG crudo inválido: se esperaba un único elemento <svg>.');
        }
        app.replaceChildren(svg);
        inspectorRenderGeneration += 1;
        const inspectorGeneration = inspectorRenderGeneration;
        scheduleInspector(source);
        scheduleInspector(source, 450);
        settleInspector(source, inspectorGeneration);
        window.parent?.postMessage({
          type: 'AURORA_COMPONENT_LAB_RENDERED',
          ok: true,
          renderToken: source.renderToken || null,
          text: String(app.textContent || '').trim().slice(0, 240),
          rawSvg: true,
        }, '*');
        return;
      }

      const { body: previewBody, entryName } = preparePreviewSource(String(source.js || ''));
      (async () => {
        // Cualquier import de basics/ (Icon, Button, hooks propios...) se
        // resuelve DE VERDAD acá, y pisa la inyección vieja de
        // AuroraComponents (names/values, viene de ui/components/index.js,
        // código que se va a borrar) -- por nombre repetido en new Function,
        // el último parámetro listado gana, así que estos van al final.
        const { names: ordNames, values: ordValues } = await resolveBasicsOverrides(String(source.js || ''));
        // Fire-and-forget: no bloquea el render (ver comentario en
        // fetchBasicsCss). Se agrega, no se reemplaza -- el CSS propio
        // (línea de arriba) ya está puesto para no flashear sin estilos.
        fetchBasicsCss(String(source.js || '')).then(depsCss => {
          if (depsCss) styleEl.textContent = `${String(source.css || '')}\n\n${depsCss}`;
        });
        if (mySeq !== renderSeq) return; // llegó un renderSource() más nuevo mientras esperábamos -- descartar
        try {
          const factory = new Function(
            'html',
            'preactHooks',
            ...names,
            ...ordNames,
            `${previewBody}\nif (typeof View === 'function') return View;\nif (typeof Component === 'function') return Component;\n${entryName ? `if (typeof ${entryName} === 'function') return ${entryName};\n` : ''}throw new Error('Define function Component() o function View()');`,
          );
          const RootComponent = factory(html, hooks, ...values, ...ordValues);
          renderRoot(RootComponent);
        } catch (e) {
          errorBox.textContent = String(e?.message || e);
          window.parent?.postMessage({ type: 'AURORA_COMPONENT_LAB_RENDERED', ok: false, renderToken: source.renderToken || null, error: String(e?.message || e) }, '*');
        }
      })();
      return;

      function renderRoot(RootComponent) {
      // Props de demo -- un componente real de basics/ (Accordion, Button,
      // etc) espera props reales; sin esto renderiza vacío/sin texto y
      // parece que "no hay preview". Props no usadas se ignoran sin romper.
      // OJO: nunca meter 'children' acá -- un componente compuesto (Accordion
      // con AccordionItem reales adentro) espera VNodes, no un string suelto;
      // forzarlo rompe la estructura entera en vez de dejarla vacía.
      const demoProps = {
        title: 'Preview', label: 'Preview',
        open: true, count: 3, icon: null, onToggle: () => {}, onClick: () => {},
      };
      mountRoot(RootComponent, demoProps);
      inspectorRenderGeneration += 1;
      const inspectorGeneration = inspectorRenderGeneration;
      scheduleInspector(source);
      scheduleInspector(source, 450);
      settleInspector(source, inspectorGeneration);
      window.parent?.postMessage({
        type: 'AURORA_COMPONENT_LAB_RENDERED',
        ok: true,
        renderToken: source.renderToken || null,
        text: String(app.textContent || '').trim().slice(0, 240),
      }, '*');
      }
    } catch (error) {
      globalThis.preact.render(null, app);
      errorBox.textContent = error?.stack || error?.message || String(error);
      window.parent?.postMessage({
        type: 'AURORA_COMPONENT_LAB_RENDERED',
        ok: false,
        renderToken: source.renderToken || null,
        error: error?.message || String(error),
      }, '*');
    }
  }

  window.addEventListener('message', event => {
    if (event.source !== window.parent) return;
    if (event.data?.type === 'AURORA_COMPONENT_LAB_PREVIEW') {
      renderSource(event.data.source || {});
      return;
    }
    if (event.data?.type === 'AURORA_COMPONENT_LAB_ANCHOR') {
      const anchor = typeof event.data.anchor === 'string' ? event.data.anchor : null;
      reapplyAnchor(anchor);
      return;
    }
    if (event.data?.type === 'AURORA_COMPONENT_LAB_INSPECTOR_SELECT') {
      if (['interact', 'select', 'inspect'].includes(event.data.mode)) interactionMode = event.data.mode;
      selectInspectorInstance(event.data.instanceId, event.data.editable === true);
      return;
    }
    if (event.data?.type === 'AURORA_COMPONENT_LAB_LAYOUT_APPLY') {
      if (typeof event.data.css === 'string') styleEl.textContent = event.data.css;
      if (event.data.layoutMode === 'snap' || event.data.layoutMode === 'free') {
        inspectorSource = { ...inspectorSource, layoutMode: event.data.layoutMode };
        updateLayoutGridVisibility();
      }
      if (Array.isArray(event.data.layerOrder)) {
        inspectorSource = { ...inspectorSource, layerOrder: event.data.layerOrder.slice(0, 600) };
        scheduleInspector(null, 0);
      }
      if (event.data.instanceId) {
        const id = String(event.data.instanceId || '');
        const scope = ['base', 'mobile', 'tablet', 'laptop', 'desktop'].includes(event.data.scope)
          ? event.data.scope : currentLayoutScope();
        const next = { ...layoutOffsets() };
        const scopes = { ...(next[id] || {}) };
        const offset = normalizeOffset(event.data.offset);
        const hasOffset = Boolean(offset.x || offset.y || offset.xPct || offset.yPct);
        if (hasOffset) scopes[scope] = offset;
        else delete scopes[scope];
        if (Object.keys(scopes).length) next[id] = scopes;
        else delete next[id];
        inspectorSource = { ...inspectorSource, layoutOverrides: next };
        const record = inspectorRecords.get(id);
        if (record) applyRecordOffset(record, scopes);
      }
    }
  });

  window.addEventListener('pagehide', () => {
    clearTimeout(inspectorRefreshTimer);
    clearInterval(highlightTimer);
    inspectorObserver.disconnect();
  }, { once: true });

  const search = new URLSearchParams(location.search);
  const slug = search.get('slug');
  if (slug) {
    try {
      const collection = search.get('kind') === 'view' ? 'views' : 'components';
      const response = await fetch(`/labs/${collection}/${encodeURIComponent(slug)}?v=${Date.now()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      renderSource(await response.json());
    } catch (error) {
      errorBox.textContent = error?.stack || error?.message || String(error);
    }
  }

  window.parent?.postMessage({ type: 'AURORA_COMPONENT_LAB_READY' }, '*');
}

async function bootPreviewHarness() {
  root.replaceChildren();
  const status = document.createElement('div');
  status.id = 'preview-harness-status';
  status.style.cssText = 'padding:12px 16px;font:14px/1.4 system-ui;background:#111;color:#fff;';
  status.textContent = 'HARNESS: esperando READY';
  root.append(status);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'width:100%;height:700px;border:0;background:#fff;';
  frame.src = '/ui/labs/apps/style-builder/index.html?preview=component&v=harness-1';
  root.append(frame);

  const source = {
    js: `function Component() {
  return html\`
    <div class="svg-test">
      <h2>Harness de preview funcionando 👋</h2>
      <p>HTM / Preact renderizado por postMessage.</p>
      <svg class="svg-test-icon" viewBox="0 0 120 120" role="img" aria-label="Estrella Aurora">
        <circle cx="60" cy="60" r="52" fill="#11131a" stroke="#8b5cf6" stroke-width="4"></circle>
        <path d="M60 24 L69 49 L96 49 L74 65 L83 92 L60 76 L37 92 L46 65 L24 49 L51 49 Z" fill="#22d3ee"></path>
      </svg>
      <strong>CSS aplicado ✨</strong>
    </div>
  \`;
}`,
    css: `.svg-test{font-family:system-ui;padding:32px;border-radius:24px;background:#f4f0ff;color:#17141f}.svg-test h2{font-size:32px;margin:0 0 8px}.svg-test-icon{display:block;width:180px;height:180px;margin:28px 0}.svg-test strong{font-size:20px}`,
  };

  const send = () => frame.contentWindow?.postMessage({ type: 'AURORA_COMPONENT_LAB_PREVIEW', source }, '*');
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow) return;
    if (event.data?.type === 'AURORA_COMPONENT_LAB_READY') {
      status.textContent = 'HARNESS: READY recibido → source enviado';
      send();
      return;
    }
    if (event.data?.type === 'AURORA_COMPONENT_LAB_RENDERED') {
      status.textContent = event.data.ok
        ? `HARNESS: RENDER OK → ${event.data.text || '(sin texto)'}`
        : `HARNESS: RENDER ERROR → ${event.data.error || 'desconocido'}`;
    }
  });
}

const params = new URLSearchParams(location.search);
if (params.get('preview') === 'component') {
  bootComponentPreview().catch(error => {
    root.textContent = error?.stack || error?.message || String(error);
  });
} else if (params.get('harness') === '1') {
  bootPreviewHarness();
}
// El caso sin query params (UI Studio "de verdad") ya no bootea acá -- se
// monta directo como tab normal, ver ui/modules/ui-studio/view/ui-studio-tab.js.

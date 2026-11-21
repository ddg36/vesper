import { Button } from '../Button.js';
import { DropdownItem } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { useFloatingMenu } from '../shared/iconButton.js';
import { Lightbox } from '../shared/image-lightbox.js';
import { listar as listarArchivos, borrar as borrarArchivo, crearDir as crearDirArchivo, escribir as escribirArchivo, renombrar as renombrarArchivo } from '../shared/aurora-files.js';
import { copiarTexto, leerTexto } from '../shared/clipboard.js';
import { checkpointScratchpadUndo, blockToMarkdown } from '../../modules/scratchpad/scripts/notas.js?v=v50-notebook-run-provenance';
import { applyBlockIndent, insertAtCaret, itemIndexAt, spliceTodoArrays, lineSpan, lineRangeSpan, LIST_SOFT_BREAK, displayText, toStorageText, currentBlockText, setLiveBlockText } from '../../modules/scratchpad/scripts/list-keys.js?v=v4';

const { html } = globalThis;
const { useRef, useState, useEffect, useLayoutEffect, useMemo } = globalThis.preactHooks;


export const SCRATCHPAD_COMMANDS = [
  { type: 'paragraph', label: 'Texto', hint: 'Bloque de escritura libre' },
  { type: 'heading_1', label: 'Título 1', hint: 'Sección principal' },
  { type: 'heading_2', label: 'Título 2', hint: 'Sección intermedia' },
  { type: 'heading_3', label: 'Título 3', hint: 'Sección pequeña' },
  { type: 'bullet', label: 'Lista', hint: 'Elemento con viñeta' },
  { type: 'todo', label: 'Tarea', hint: 'Compromiso verificable' },
  { type: 'quote', label: 'Cita', hint: 'Fragmento citado' },
  { type: 'code', label: 'Código', hint: 'Celda ejecutable de Aurora Notebook' },
  { type: 'callout', label: 'Aviso', hint: 'Idea que debe destacar' },
  { type: 'toggle', label: 'Desplegable', hint: 'Detalle plegable' },
  { type: 'image', label: 'Imagen', hint: 'Pega o carga una imagen' },
  { type: 'bookmark', label: 'Enlace', hint: 'Referencia recuperable' },
  { type: 'divider', label: 'Separador', hint: 'Cambio visual de sección' },
  { type: 'mini_table', label: 'Tabla', hint: 'Datos estructurados' },
  { type: 'mini_kanban', label: 'Tablero', hint: 'Flujo por columnas' },
  { type: 'form_field', label: 'Campo', hint: 'Etiqueta + valor — apilá varios para un formulario' },
  { type: 'drawing', label: 'Pizarra', hint: 'Cuadrícula de texto: cada punto se reemplaza al escribir' },
];

function cx(...items) {
  return items.filter(Boolean).join(' ');
}

function pageInitial(title) {
  const t = String(title || '').trim();
  return t ? t[0].toUpperCase() : '•';
}

const EMOJI_CHOICES = [
  '📝', '📌', '📋', '✅', '🎯', '💡', '🔥', '⭐',
  '🚀', '📚', '📖', '📁', '🔖', '💻', '🖥️', '⚙️',
  '🔧', '🎨', '🎵', '🎧', '🎮', '📷', '📊', '📈',
  '🧠', '💬', '🔗', '🌐', '☕', '🍕', '🌙', '☀️',
  '🌈', '🦙', '🐱', '🐶', '👾', '🏆', '🏠', '🔒',
];

function ScratchpadIconPicker({ icon, title, onIcon, boxClass }) {
  const menu = useFloatingMenu({ anchor: 'below' });
  const pick = (value) => { onIcon?.(value); menu.close(); };
  return html`
    <div class="">
      <button
        ref=${menu.anchorRef}
        type="button"
        class=${boxClass}
        title="Cambiar ícono"
        onClick=${menu.toggle}
      >${icon || pageInitial(title)}</button>
      <${menu.FloatingMenu} class="">
        <input
          class=""
          value=${icon || ''}
          maxlength="4"
          placeholder=${pageInitial(title)}
          title="Escribir o pegar un emoji / texto corto"
          onInput=${(e) => onIcon?.(e.currentTarget.value)}
        />
        <div class="">
          <button type="button" class="" title="Sin ícono (usa la inicial)" onMouseDown=${(e) => { e.preventDefault(); pick(''); }}>⌫</button>
          ${EMOJI_CHOICES.map(e => html`
            <button type="button" class="" key=${e} onMouseDown=${(ev) => { ev.preventDefault(); pick(e); }}>${e}</button>
          `)}
        </div>
      <//>
    </div>
  `;
}

function inputText(el) {
  return el?.value ?? '';
}

// .sp-editable ya tiene field-sizing:content en CSS -- el navegador
// autocrece el textarea solo, sin JS. Si el runtime lo soporta, el ajuste
// manual de abajo (leer scrollHeight fuerza reflow sincronico) es trabajo
// duplicado en cada tecla de cada bloque. Se saltea cuando hay soporte,
// se deja como fallback para runtimes viejos que no lo entienden.
const SUPPORTS_FIELD_SIZING = typeof CSS !== 'undefined' && !!CSS.supports?.('field-sizing', 'content');

function autoSize(el) {
  if (!el || el.tagName !== 'TEXTAREA' || SUPPORTS_FIELD_SIZING) return;
  el.style.height = 'auto';
  el.style.height = `${Math.max(el.scrollHeight, 28)}px`;
}

// Cabecal UNICO (icono+titulo+desc+menu Files/Edit/Selection): se renderiza
// una sola vez para todo Scratchpad, incluso con el split interno abierto --
// antes vivia adentro de ScratchpadPaneShell y se duplicaba, un cabezal por
// panel. Sus datos/acciones siempre corresponden al panel con foco (ver
// Scratchpad() en view/scratchpad.js), nunca a un panel fijo.
export function ScratchpadHeader({
  page,
  onTitleInput,
  onDescriptionInput,
  onPageIcon,
  createPanelOpen,
  onToggleCreatePanel,
  storageOk,
  onSave,
  onImport,
  onExport,
  onExportJson,
  onPaste,
  onCopy,
  onClear,
  onUndo,
  canUndo,
  onRedo,
  canRedo,
  splitOpen,
  onToggleSplit,
  onCreatePage,
  onDuplicatePage,
  onDeletePage,
  onCopyActiveBlock,
  onPasteActiveBlock,
  onDuplicateActiveBlock,
  onMoveActiveBlockUp,
  onMoveActiveBlockDown,
  onDeleteActiveBlock,
}) {
  return html`
    <header class="">
      <div class="">
        <${ScratchpadIconPicker} icon=${page.icon} title=${page.title} onIcon=${(icon) => onPageIcon?.(page.id, icon)} boxClass="sp-page-icon sp-page-icon-inline" />
        ${page.icon && html`<button type="button" class="" title="Quitar emoji (volver a la inicial)" onClick=${() => onPageIcon?.(page.id, '')}>↺</button>`}
        <textarea
          class=""
          spellcheck=${true}
          rows="1"
          data-placeholder="Untitled"
          placeholder="Untitled"
          value=${page.title || ''}
          onInput=${(e) => { autoSize(e.currentTarget); onTitleInput(inputText(e.currentTarget)); }}
        ></textarea>
        <div class=""></div>
        <${ScratchpadMenuBar}
          createPanelOpen=${createPanelOpen}
          onToggleCreatePanel=${onToggleCreatePanel}
          storageOk=${storageOk}
          onSave=${onSave}
          onImport=${onImport}
          onExport=${onExport}
          onExportJson=${onExportJson}
          onPaste=${onPaste}
          onCopy=${onCopy}
          onClear=${onClear}
          onUndo=${onUndo}
          canUndo=${canUndo}
          onRedo=${onRedo}
          canRedo=${canRedo}
          splitOpen=${splitOpen}
          onToggleSplit=${onToggleSplit}
          onCreatePage=${onCreatePage}
          onDuplicatePage=${onDuplicatePage}
          onDeletePage=${onDeletePage}
          onCopyActiveBlock=${onCopyActiveBlock}
          onPasteActiveBlock=${onPasteActiveBlock}
          onDuplicateActiveBlock=${onDuplicateActiveBlock}
          onMoveActiveBlockUp=${onMoveActiveBlockUp}
          onMoveActiveBlockDown=${onMoveActiveBlockDown}
          onDeleteActiveBlock=${onDeleteActiveBlock}
        />
      </div>
      <textarea
        class=""
        spellcheck=${true}
        rows="1"
        data-placeholder="Add a short note about this workspace"
        placeholder="Add a short note about this workspace"
        value=${page.description || ''}
        onInput=${(e) => { autoSize(e.currentTarget); onDescriptionInput(inputText(e.currentTarget)); }}
      ></textarea>
    </header>
  `;
}

// Contenido de UNA nota: toggle de vista, topbar y el area de scroll
// (children = el editor). El cabezal (icono/titulo/desc/menu) NO vive aca --
// es unico para todo Scratchpad (ver ScratchpadHeader). Se separo de la nav
// (lista de notas) para que el split interno de Scratchpad pueda montar dos
// de estos lado a lado compartiendo una unica nav y un unico cabezal.
export function ScratchpadPaneShell({
  blocks = [],
  createPanelOpen = false,
  stats,
  onToggleCreatePanel,
  onAddBlock,
  surface = 'blocks',
  onSurfaceChange,
  explorerSlotId = 'sp-explorer-toolbar-slot',
  paneExtra,
  children,
}) {
  return html`
    <div class="">
      <div class="" aria-hidden="true"></div>
      <div class="">
        <div class="">
          <div class="">
            <button type="button" class=${surface === 'blocks' ? 'is-active' : undefined} onClick=${() => onSurfaceChange?.('blocks')}>Bloques</button>
            <button type="button" class=${surface === 'explorer' ? 'is-active' : undefined} onClick=${() => onSurfaceChange?.('explorer')}>Vista lectura</button>
            <button type="button" class=${surface === 'files' ? 'is-active' : undefined} onClick=${() => onSurfaceChange?.('files')}>Archivos</button>
            ${blocks.some(b => b.type === 'form_field') && html`
              <button type="button" class=${surface === 'form' ? 'is-active' : undefined} onClick=${() => onSurfaceChange?.('form')}>Formulario</button>
            `}
            ${surface === 'explorer' && html`<span class="">Solo lectura · elegí Bloques para editar</span>`}
            <div id=${explorerSlotId} class=""></div>
            ${paneExtra}
          </div>
        </div>
        <div class="">
          ${children}
        </div>
      </div>
      <div class="" title="Estadísticas del documento">
        ${stats.blocks} blocks · ${stats.words} words · ~${stats.tokens} tokens${stats.read && html`
          · ${stats.read.minutes} min read · ${stats.read.headings} sections · ${stats.read.tasks} tasks
        `}
      </div>
      ${createPanelOpen && html`
        <${ScratchpadCreatePanel}
          commands=${SCRATCHPAD_COMMANDS}
          onClose=${onToggleCreatePanel}
          onAddBlock=${onAddBlock}
        />
      `}
    </div>
  `;
}

const QUICK_ACCESS_DEFAULT_ORDER = ['new-note', 'add-heading', 'insert', 'save', 'paste', 'copy', 'new-file', 'import-md', 'import-folder'];

function ScratchpadNavContent({ page, pages, activePageId, surface = 'blocks', onSurfaceChange, mdHeadings = [], headings, query, storageOk, statusLabel, onQuery, onAddBlock, onCreatePage, onSelectPage, onDuplicatePage, onDeletePage, onPageIcon, createPanelOpen, onToggleCreatePanel, onSave, onPaste, onCopy, quickAccessOrder = [], onReorderQuickAccess, visiblePages, visibleFiles = [], fileTree, onOpenFile, onNuevoArchivoReal, onImportarMd, onImportarCarpeta }) {
  const [treeOpen, setTreeOpen] = useState({});
  const toggleTreeDir = (path) => setTreeOpen(prev => ({ ...prev, [path]: !prev[path] }));
  // El titulo de la pagina se exporta como H1 en el markdown (exportarPaginaMd
  // antepone "# titulo") -- el outline de Explorar ya lo cuenta. Para que
  // ambos modos muestren la misma lista lo agregamos aca tambien.
  const blocksOutline = page?.title?.trim()
    ? [{ id: null, text: page.title, isTitle: true }, ...headings]
    : headings;
  const quickAccessDefs = {
    'new-note': { icon: '+', label: 'New note', title: 'New note', onClick: onCreatePage },
    'add-heading': { icon: '#', label: 'Add heading', title: 'Add heading block', onClick: () => onAddBlock('heading_2') },
    insert: { icon: '▤', label: 'Insertar', title: 'Insertar bloque o vista', onClick: onToggleCreatePanel, active: createPanelOpen },
    save: { icon: '⇩', label: 'Guardar', title: 'Guardar en la base de datos', onClick: onSave, hidden: !storageOk },
    paste: { icon: '⎘', label: 'Pegar', title: 'Pegar desde el portapapeles', onClick: onPaste },
    copy: { icon: '⧉', label: 'Copiar', title: 'Copiar como Markdown', onClick: onCopy },
    'new-file': { icon: '◆', label: 'Archivo real', title: 'Crear archivo .md real en disco', onClick: onNuevoArchivoReal, hidden: !onNuevoArchivoReal },
    'import-md': { icon: '⇧', label: 'Importar .md', title: 'Importar archivos .md', onClick: onImportarMd, hidden: !onImportarMd },
    'import-folder': { icon: '⊞', label: 'Importar carpeta', title: 'Importar carpeta de .md', onClick: onImportarCarpeta, hidden: !onImportarCarpeta },
  };
  const order = [
    ...quickAccessOrder.filter(id => quickAccessDefs[id]),
    ...QUICK_ACCESS_DEFAULT_ORDER.filter(id => !quickAccessOrder.includes(id)),
  ];
  const quickAccessItems = order.filter(id => !quickAccessDefs[id].hidden);

  const moveQuickAccess = (id, dir) => {
    const idx = quickAccessItems.indexOf(id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= quickAccessItems.length) return;
    const nextVisible = [...quickAccessItems];
    [nextVisible[idx], nextVisible[swapIdx]] = [nextVisible[swapIdx], nextVisible[idx]];
    const hiddenIds = order.filter(x => !quickAccessItems.includes(x));
    onReorderQuickAccess?.([...nextVisible, ...hiddenIds]);
  };

  const handleQaDragStart = (id) => (e) => {
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
  };
  const handleQaDragOver = (e) => e.preventDefault();
  const handleQaDrop = (targetId) => (e) => {
    e.preventDefault();
    const draggedId = e.dataTransfer.getData('text/plain');
    if (!draggedId || draggedId === targetId || !quickAccessItems.includes(draggedId)) return;
    const nextVisible = quickAccessItems.filter(x => x !== draggedId);
    nextVisible.splice(nextVisible.indexOf(targetId), 0, draggedId);
    const hiddenIds = order.filter(x => !quickAccessItems.includes(x));
    onReorderQuickAccess?.([...nextVisible, ...hiddenIds]);
  };

  return html`
    <div class="">
      <${ScratchpadIconPicker} icon=${page.icon} title=${page.title} onIcon=${(icon) => onPageIcon?.(page.id, icon)} boxClass="sp-icon-box" />
      <strong>${page.title || 'Scratchpad'}</strong>
      <span class=${'sp-nav-status text-[10px] ' + (storageOk ? 'text-aurora-success' : 'text-aurora-error')} title=${`${statusLabel || ''} — ${storageOk ? 'SQLite por nota' : 'Conectando con SQLite'}`}>●</span>
    </div>
    <div class="">
      <small>Vista</small>
      <button
        type="button"
        title=${surface === 'blocks' ? 'Cambiar a vista Markdown' : 'Cambiar a nota normal'}
        onClick=${() => onSurfaceChange?.(surface === 'blocks' ? 'explorer' : 'blocks')}
      ><span>${surface === 'blocks' ? '▥' : 'M'}</span><em>${surface === 'blocks' ? 'Nota' : 'MD'}</em></button>
    </div>
    <div class="">
      <small>Quick access</small>
      <div class="">
        ${quickAccessItems.map((id, index) => {
          const def = quickAccessDefs[id];
          return html`
            <div
              class=""
              draggable="true"
              onDragStart=${handleQaDragStart(id)}
              onDragOver=${handleQaDragOver}
              onDrop=${handleQaDrop(id)}
            >
              <button type="button" class=${def.active ? 'is-active' : undefined} onClick=${def.onClick} title=${def.title}>
                <span>${def.icon}</span><em>${def.label}</em>
              </button>
              <div class="">
                <button type="button" class="" title="Move up" disabled=${index === 0} onClick=${() => moveQuickAccess(id, -1)}>▲</button>
                <button type="button" class="" title="Move down" disabled=${index === quickAccessItems.length - 1} onClick=${() => moveQuickAccess(id, 1)}>▼</button>
              </div>
            </div>
          `;
        })}
      </div>
    </div>
    <div class="">
      <small>Notes</small>
      <input
        class=""
        value=${query}
        placeholder="Search notes"
        onInput=${(e) => onQuery?.(e.currentTarget.value)}
      />
      <div class="">
        ${visiblePages.map(item => html`
          <div class=${cx('sp-note-row', item.id === activePageId && 'is-active')}>
            <button type="button" onClick=${() => onSelectPage(item.id)} title=${item.title || 'Untitled'}>
              <span>${item.icon || pageInitial(item.title)}</span><em>${item.title || 'Untitled'}</em>
            </button>
            <button type="button" class="" title="Duplicate note" onClick=${() => onDuplicatePage(item.id)}>copy</button>
            <button type="button" class="" title="Delete note" disabled=${pages.length <= 1} onClick=${() => onDeletePage(item.id)}>x</button>
          </div>
        `)}
        ${!visiblePages.length && html`<p>No matching notes</p>`}
      </div>
    </div>
    ${(visibleFiles.length > 0 || onOpenFile) && html`
      <div class="">
        <small>Archivos</small>
        <div class="">
          ${fileTree
            ? fileTree.map(node => html`
                <${ScratchpadFileTreeRow} key=${node.path} node=${node} depth=${0} abierto=${treeOpen} onToggle=${toggleTreeDir} onOpenFile=${onOpenFile} />
              `)
            : visibleFiles.map(item => html`
                <div class="">
                  <button type="button" onClick=${() => onOpenFile?.(item.path)} title=${item.path}>
                    <span>◆</span><em>${item.name}</em>
                  </button>
                </div>
              `)}
          ${!visibleFiles.length && html`<p>Sin archivos .md reales</p>`}
        </div>
      </div>
    `}
    <div class="">
      <small>Outline</small>
      <div class="">
        ${surface === 'blocks'
          ? (blocksOutline.length
              ? blocksOutline.map(item => item.isTitle
                  ? html`<button type="button" title=${item.text} onClick=${() => document.querySelector('.sp-page-title')?.scrollIntoView({ block: 'start' })}><span>#</span><em>${(item.text || '').slice(0, 3)}</em></button>`
                  : html`<button type="button" title=${item.text} onClick=${() => document.querySelector(`[data-block-id="${item.id}"]`)?.scrollIntoView({ block: 'center' })}><span>#</span><em>${(item.text || '').slice(0, 3)}</em></button>`)
              : html`<p>No headings yet</p>`)
          : (mdHeadings.length
              ? mdHeadings.map(h => html`<button type="button" title=${h.title} onClick=${() => document.getElementById('notes-explorer-scroll')?.querySelector(`#${CSS.escape(h.id)}`)?.scrollIntoView({ block: 'start' })}><span>${'#'.repeat(Math.min(h.level || 1, 3))}</span><em>${(h.title || '').slice(0, 3)}</em></button>`)
              : html`<p>Sin outline</p>`)}
      </div>
    </div>
  `;
}

// Arma el arbol de carpetas del lado del cliente a partir de la lista PLANA
// que ya se cargo entera (realFiles) -- nada de pedidos lazy por carpeta al
// servidor (eso es lo que hacia md-reader con FileTree.js+listar(), pero acá
// ya tenemos todo en memoria, pedir de nuevo por carpeta seria mas trabajo
// para el mismo resultado). Carpetas antes que archivos, alfabetico.
function buildFileTree(files, root) {
  const cleanRoot = String(root || '').replace(/\/+$/, '');
  const rootChildren = new Map();
  for (const file of files) {
    const rel = cleanRoot && file.path?.startsWith(`${cleanRoot}/`) ? file.path.slice(cleanRoot.length + 1) : file.path;
    const parts = String(rel || file.name || '').split('/').filter(Boolean);
    let children = rootChildren;
    let pathAcc = cleanRoot;
    for (let i = 0; i < parts.length - 1; i++) {
      pathAcc = pathAcc ? `${pathAcc}/${parts[i]}` : parts[i];
      let node = children.get(parts[i]);
      if (!node) {
        node = { type: 'dir', name: parts[i], path: pathAcc, children: new Map() };
        children.set(parts[i], node);
      }
      children = node.children;
    }
    const fileName = parts[parts.length - 1] || file.name;
    children.set(`\0${fileName}`, { type: 'file', name: fileName, path: file.path });
  }
  function toArray(map) {
    const items = [...map.values()].map(node => node.type === 'dir' ? { ...node, children: toArray(node.children) } : node);
    items.sort((a, b) => a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name));
    return items;
  }
  return toArray(rootChildren);
}

function ScratchpadFileTreeRow({ node, depth, abierto, onToggle, onOpenFile }) {
  const indent = `padding-left:${depth * 14 + 8}px`;
  if (node.type === 'file') {
    return html`
      <div class="">
        <button type="button" style=${indent} onClick=${() => onOpenFile?.(node.path)} title=${node.path}>
          <span>◆</span><em>${node.name}</em>
        </button>
      </div>
    `;
  }
  const open = !!abierto[node.path];
  return html`
    <div>
      <div class="">
        <button type="button" style=${indent} onClick=${() => onToggle(node.path)}>
          <span>${open ? '▾' : '▸'}</span><em>${node.name}</em>
        </button>
      </div>
      ${open && node.children.map(child => html`
        <${ScratchpadFileTreeRow} key=${child.path} node=${child} depth=${depth + 1} abierto=${abierto} onToggle=${onToggle} onOpenFile=${onOpenFile} />
      `)}
    </div>
  `;
}

export function ScratchpadWorkspaceNav({
  page,
  pages = [],
  activePageId,
  blocks = [],
  surface = 'blocks',
  onSurfaceChange,
  mdHeadings = [],
  collapsed,
  query = '',
  storageOk,
  statusLabel,
  onToggle,
  onQuery,
  onAddBlock,
  onCreatePage,
  onSelectPage,
  onDuplicatePage,
  onDeletePage,
  onPageIcon,
  createPanelOpen,
  onToggleCreatePanel,
  onSave,
  onPaste,
  onCopy,
  quickAccessOrder = [],
  onReorderQuickAccess,
  realFiles = [],
  root,
  onOpenFile,
  onNuevoArchivoReal,
  onImportarMd,
  onImportarCarpeta,
}) {
  const headings = blocks.filter(block => block.type?.startsWith('heading') && block.text?.trim());
  const noteQuery = String(query || '').trim().toLowerCase();
  const visiblePages = noteQuery
    ? pages.filter(item => `${item.title || ''} ${item.description || ''}`.toLowerCase().includes(noteQuery))
    : pages;
  const visibleFiles = noteQuery
    ? realFiles.filter(item => `${item.path || ''}`.toLowerCase().includes(noteQuery))
    : realFiles;
  // Sin busqueda: arbol de carpetas de verdad (armado del lado del cliente
  // desde realFiles, que ya esta cargado -- sin pedidos nuevos por carpeta,
  // simple y sin costo extra). Con busqueda: se queda con la lista plana de
  // arriba, ya filtra bien y no hace falta reconstruir el arbol para eso.
  const fileTree = useMemo(() => (noteQuery ? null : buildFileTree(realFiles, root)), [realFiles, root, noteQuery]);
  const navMenu = useFloatingMenu({ anchor: 'fill', openControlled: !collapsed, onRequestClose: onToggle });

  const contentEl = html`
    <${ScratchpadNavContent}
      page=${page} pages=${pages} activePageId=${activePageId} surface=${surface} onSurfaceChange=${onSurfaceChange} mdHeadings=${mdHeadings}
      headings=${headings} query=${query}
      storageOk=${storageOk} statusLabel=${statusLabel}
      onQuery=${onQuery} onAddBlock=${onAddBlock} onCreatePage=${onCreatePage}
      onSelectPage=${onSelectPage} onDuplicatePage=${onDuplicatePage} onDeletePage=${onDeletePage}
      onPageIcon=${onPageIcon}
      createPanelOpen=${createPanelOpen} onToggleCreatePanel=${onToggleCreatePanel}
      onSave=${onSave} onPaste=${onPaste} onCopy=${onCopy}
      quickAccessOrder=${quickAccessOrder} onReorderQuickAccess=${onReorderQuickAccess}
      visiblePages=${visiblePages}
      visibleFiles=${visibleFiles}
      fileTree=${fileTree}
      onOpenFile=${onOpenFile}
      onNuevoArchivoReal=${onNuevoArchivoReal}
      onImportarMd=${onImportarMd}
      onImportarCarpeta=${onImportarCarpeta}
    />
  `;

  return html`
    <aside class="is-collapsed">
      <${Button} icon="menu" iconOnly btnRef=${navMenu.anchorRef} class="" title="Abrir navegación" onClick=${onToggle} />
      ${contentEl}
    </aside>
    <${navMenu.FloatingMenu} class="">
      <${Button} icon="close" iconOnly class="" title="Cerrar navegación" onClick=${onToggle} />
      ${contentEl}
    <//>
  `;
}

// Un item de menu Files/Edit/Selection: boton + desplegable propio. Deshabilitado
// (fn null/undefined) se ve atenuado y no clickeable -- para Selection, que
// depende de que haya un bloque activo.
function ScratchpadMenuAction({ act, fn, icon, label, active, danger }) {
  return html`
    <${DropdownItem}
      class=${cx(!fn && 'is-disabled', danger && 'sp-page-actions-danger')}
      active=${active}
      onClick=${fn ? act(fn) : undefined}
    ><${Icon} name=${icon} size=${14}/> ${label}<//>
  `;
}

// Un boton del menu (Files/Edit/Selection) con su propio desplegable
// independiente -- useFloatingMenu (no <Dropdown>): calcula la posicion en JS
// con getBoundingClientRect + position:fixed, se acomoda solo cerca del borde
// de una pantalla angosta. <Dropdown> posiciona con left:0/right:0 CSS puro
// relativo a su contenedor -- con el trigger pegado al borde derecho y
// min-width empujando el ancho, el cuadro se iba afuera de la pantalla (solo
// se veian los iconos, el texto quedaba fuera de la vista).
function ScratchpadMenuButton({ label, render }) {
  const menu = useFloatingMenu({ anchor: 'below' });
  const act = (fn) => () => { fn?.(); menu.close(); };
  return html`
    <div class="">
      <button ref=${menu.anchorRef} type="button" class="" onClick=${menu.toggle}>${label}</button>
      <${menu.FloatingMenu} class="">
        ${render(act)}
      <//>
    </div>
  `;
}

// Barra de menu estilo escritorio (Files / Edit / Selection) junto al titulo
// de la nota -- reemplaza la fila de chips fija que antes competia por
// espacio horizontal en el topbar. Selection opera sobre el bloque ACTIVO
// (ui.activeBlockId): no hay hoy un estado de "que texto esta seleccionado"
// a nivel de pagina, asi que --a diferencia de Selection en VS Code-- estas
// acciones son sobre el bloque entero, no sobre un rango de texto.
export function ScratchpadMenuBar({
  storageOk,
  createPanelOpen,
  onToggleCreatePanel,
  onSave,
  onImport,
  onExport,
  onExportJson,
  onPaste,
  onCopy,
  onClear,
  onUndo,
  canUndo,
  onRedo,
  canRedo,
  splitOpen,
  onToggleSplit,
  onCreatePage,
  onDuplicatePage,
  onDeletePage,
  onCopyActiveBlock,
  onPasteActiveBlock,
  onDuplicateActiveBlock,
  onMoveActiveBlockUp,
  onMoveActiveBlockDown,
  onDeleteActiveBlock,
}) {
  return html`
    <div class="">
      <${ScratchpadMenuButton} label="Files" render=${act => html`
        <${ScratchpadMenuAction} act=${act} fn=${onCreatePage} icon="plus" label="Nueva nota"/>
        <${ScratchpadMenuAction} act=${act} fn=${onImport} icon="upload" label="Importar"/>
        <${ScratchpadMenuAction} act=${act} fn=${onExport} icon="download" label="Exportar Markdown"/>
        <${DropdownItem} onClick=${act(onExportJson)}><span aria-hidden="true">{ }</span> Exportar JSON<//>
        <${ScratchpadMenuAction} act=${act} fn=${onDuplicatePage} icon="duplicateTab" label="Duplicar nota"/>
        <${ScratchpadMenuAction} act=${act} fn=${onDeletePage} icon="trash" label="Eliminar nota" danger=${true}/>
        ${storageOk && html`<${ScratchpadMenuAction} act=${act} fn=${onSave} icon="save" label="Guardar"/>`}
      `}/>
      <${ScratchpadMenuButton} label="Edit" render=${act => html`
        <${ScratchpadMenuAction} act=${act} fn=${canUndo ? onUndo : null} icon="history" label="Deshacer"/>
        <${ScratchpadMenuAction} act=${act} fn=${canRedo ? onRedo : null} icon="repeat" label="Rehacer"/>
        <${ScratchpadMenuAction} act=${act} fn=${onCopyActiveBlock} icon="copy" label="Copiar bloque"/>
        <${ScratchpadMenuAction} act=${act} fn=${onPasteActiveBlock} icon="clipboard" label="Pegar en bloque"/>
        <${ScratchpadMenuAction} act=${act} fn=${onToggleCreatePanel} icon="plus" label="Insertar bloque" active=${createPanelOpen}/>
        <${ScratchpadMenuAction} act=${act} fn=${onClear} icon="trash" label="Vaciar nota" danger=${true}/>
      `}/>
      <${ScratchpadMenuButton} label="Selection" render=${act => html`
        <${ScratchpadMenuAction} act=${act} fn=${onDuplicateActiveBlock} icon="duplicateTab" label="Duplicar bloque"/>
        <${ScratchpadMenuAction} act=${act} fn=${onMoveActiveBlockUp} icon="chevronUp" label="Mover arriba"/>
        <${ScratchpadMenuAction} act=${act} fn=${onMoveActiveBlockDown} icon="chevronDown" label="Mover abajo"/>
        <${ScratchpadMenuAction} act=${act} fn=${onDeleteActiveBlock} icon="trash" label="Eliminar bloque" danger=${true}/>
      `}/>
      ${onToggleSplit && html`
        <button type="button" class=${cx('sp-menu-trigger', splitOpen && 'is-active')} onClick=${onToggleSplit} title=${splitOpen ? 'Cerrar el split de Scratchpad' : 'Dividir Scratchpad en dos paneles'}>
          <${Icon} name="split" size=${14}/>
        </button>
      `}
      ${onPaste && html`
        <button type="button" class="" onClick=${onPaste} title="Pegar nota completa desde el portapapeles">
          <${Icon} name="clipboard" size=${14}/>
        </button>
      `}
      ${onCopy && html`
        <button type="button" class="" onClick=${onCopy} title="Copiar nota completa como Markdown">
          <${Icon} name="copy" size=${14}/>
        </button>
      `}
    </div>
  `;
}

export function ScratchpadNotebookToolbar({ executableCount = 0, staleCount = 0, failedCount = 0, outputCount = 0, historyCount = 0, hasActiveExecutable = false, state = {}, currentPageId = null, runningPageTitle = '', lastRun = null, stopOnError = false, onStopOnErrorChange, onRunAll, onRunStale, onRunFailed, onNextStale, onNextFailed, onRunAbove, onRunBelow, onRestartRunAll, onStop, onClearOutputs, onClearHistory }) {
  const busy = state.status === 'running' || state.status === 'stopping';
  const stopping = state.status === 'stopping';
  const current = Math.max(0, Number(state.current) || 0);
  const total = Math.max(0, Number(state.total) || 0);
  const foreignRun = busy && !!state.pageId && !!currentPageId && state.pageId !== currentPageId;
  const runningPageLabel = foreignRun ? ` · otra nota${runningPageTitle ? `: ${runningPageTitle}` : ''}` : '';
  const pendingStatus = staleCount ? `${staleCount} ${staleCount === 1 ? 'pendiente' : 'pendientes'}` : '';
  const lastRunStatus = lastRun
    ? `${lastRun.completed}/${lastRun.total} ejecutadas · ${lastRun.ok} ok · ${lastRun.failed} errores${lastRun.timedOut ? ` · ${lastRun.timedOut} timeout` : ''}${lastRun.cancelled ? ` · ${lastRun.cancelled} canceladas` : ''}${lastRun.busy ? ` · ${lastRun.busy} no ejecutada${lastRun.busy === 1 ? '' : 's'}` : ''}${lastRun.unavailable ? ` · ${lastRun.unavailable} sin runner` : ''}${lastRun.stoppedOnError ? ' · detenido en error' : ''}${lastRun.stoppedBusy ? ' · runner ocupado' : ''}${lastRun.stoppedUnavailable ? ' · runner no disponible' : ''} · ${lastRun.durationMs} ms${pendingStatus ? ` · ${pendingStatus}` : ''}`
    : '';
  const status = busy
    ? `${stopping ? 'Deteniendo' : 'Ejecutando'}${runningPageLabel}${total ? ` · ${current}/${total}` : ''}${state.lang ? ` · ${state.lang}` : ''}`
    : lastRunStatus || `${executableCount} ${executableCount === 1 ? 'celda ejecutable' : 'celdas ejecutables'}${pendingStatus ? ` · ${pendingStatus}` : ''}${outputCount ? ` · ${outputCount} con salida` : ''}`;

  return html`
    <div class="" role="toolbar" aria-label="Ejecución de Aurora Notebook">
      <div class="">
      <button type="button" class="" disabled=${busy || !executableCount} onClick=${onRunAll} title="Ejecutar todas las celdas Python, JavaScript, Bash y JSON en orden · Ctrl/Cmd+Shift+Enter">
        <${Icon} name="play" size=${12}/> Run all
      </button>
      <button type="button" class="" disabled=${busy || !staleCount} onClick=${onRunStale} title="Ejecutar sólo celdas nuevas o cuyo código, runtime o timeout cambió desde su última ejecución">
        <${Icon} name="play" size=${11}/> Run stale${staleCount ? ` · ${staleCount}` : ''}
      </button>
      <button type="button" class="" disabled=${busy || !failedCount} onClick=${onRunFailed} title="Reintentar sólo celdas cuyo último resultado falló o agotó su timeout; las canceladas manualmente no se incluyen">
        <${Icon} name="play" size=${11}/> Run failed${failedCount ? ` · ${failedCount}` : ''}
      </button>
      <button type="button" class="is-nav" disabled=${!staleCount} onClick=${onNextStale} title="Ir a la siguiente celda pendiente desde el bloque con foco; al llegar al final continúa desde arriba">
        <${Icon} name="chevronDown" size=${11}/> Next stale${staleCount ? ` · ${staleCount}` : ''}
      </button>
      <button type="button" class="is-nav" disabled=${!failedCount} onClick=${onNextFailed} title="Ir a la siguiente celda con error o timeout; al llegar al final continúa desde arriba">
        <${Icon} name="chevronDown" size=${11}/> Next failed${failedCount ? ` · ${failedCount}` : ''}
      </button>
      <button
        type="button"
        class=${cx('sp-notebook-action', stopOnError && 'is-primary')}
        disabled=${busy}
        aria-pressed=${stopOnError}
        onClick=${onStopOnErrorChange}
        title="Si está activo, cualquier error o timeout detiene la cola antes de ejecutar la siguiente celda"
      >Stop on error: ${stopOnError ? 'On' : 'Off'}</button>
      <button type="button" class="" disabled=${busy || !hasActiveExecutable} onClick=${onRunAbove} title="Ejecutar las celdas hasta la celda de código con foco">
        Run above
      </button>
      <button type="button" class="" disabled=${busy || !hasActiveExecutable} onClick=${onRunBelow} title="Ejecutar desde la celda de código con foco hasta el final">
        Run below
      </button>
      <button type="button" class="" disabled=${busy || !executableCount} onClick=${onRestartRunAll} title="Limpiar todas las salidas y ejecutar el Notebook completo desde cero">
        <${Icon} name="trash" size=${11}/><${Icon} name="play" size=${11}/> Restart & run
      </button>
      <button type="button" class="" disabled=${!busy || stopping} onClick=${onStop} aria-keyshortcuts="Control+. Meta+." title="Cancelar la ejecución actual · Ctrl/Cmd+.">
        <${Icon} name="stop" size=${12}/> ${stopping ? 'Stopping…' : 'Stop'}
      </button>
      <button type="button" class="" disabled=${busy || !outputCount} onClick=${onClearOutputs} title="Limpiar todas las salidas de código de esta nota">
        <${Icon} name="trash" size=${12}/> Clear outputs
      </button>
      <button type="button" class="" disabled=${busy || !historyCount} onClick=${onClearHistory} title="Eliminar el historial de ejecuciones de esta nota sin tocar la salida actual">
        Clear history${historyCount ? ` · ${historyCount}` : ''}
      </button>
      </div>
      <span class="" aria-live="polite" title=${status}>${status}</span>
    </div>
  `;
}

export function ScratchpadCreatePanel({ commands = SCRATCHPAD_COMMANDS, onClose, onAddBlock }) {
  const groups = [
    { title: 'Basic', types: ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bullet', 'todo', 'quote'] },
    { title: 'Rich', types: ['callout', 'toggle', 'image', 'bookmark', 'code', 'divider'] },
    { title: 'Views', types: ['mini_table', 'mini_kanban', 'form_field', 'drawing'] },
  ];
  const byType = new Map(commands.map(cmd => [cmd.type, cmd]));
  const pick = (event) => {
    const button = event.target?.closest?.('[data-block-type]');
    const type = button?.dataset?.blockType;
    if (!type) return;
    event.preventDefault();
    onAddBlock(type);
  };
  return html`
    <aside class="is-open" onClick=${pick}>
      <div class="">
        <strong>Insert block</strong>
        <button type="button" title="Close create panel" onClick=${onClose}>x</button>
      </div>
      ${groups.map(group => html`
        <section class="">
          <small>${group.title}</small>
          ${group.types.map(type => {
            const cmd = byType.get(type);
            if (!cmd) return null;
            return html`
              <button type="button" data-block-type=${type}>
                <span>${blockGlyph(type)}</span>
                <div><strong>${cmd.label}</strong><em>${cmd.hint}</em></div>
              </button>
            `;
          })}
        </section>
      `)}
    </aside>
  `;
}

function blockGlyph(type) {
  if (type === 'paragraph') return 'T';
  if (type === 'bullet') return '•';
  if (type === 'todo') return '☐';
  if (type === 'quote') return '"';
  if (type === 'code') return '{}';
  if (type === 'image') return 'img';
  if (type === 'bookmark') return 'url';
  if (type === 'callout') return 'i';
  if (type === 'toggle') return '▸';
  if (type === 'divider') return '—';
  if (type === 'mini_table') return '▦';
  if (type === 'mini_kanban') return '▥';
  if (type === 'form_field') return '▭';
  if (type === 'drawing') return '⠿';
  if (type?.startsWith('heading')) return '#';
  return '+';
}

export function ScratchpadBlockEditor(props) {
  const { blocks, onAddBlock, onPasteImage } = props;
  const handlePaste = (event) => {
    const files = [
      ...(event.clipboardData?.files || []),
      ...(event.clipboardData?.items || []),
    ];
    const imageFile = files
      .map(item => typeof item.getAsFile === 'function' ? item.getAsFile() : item)
      .find(file => file?.type?.startsWith('image/'));

    if (!imageFile) return;
    event.preventDefault();
    const reader = new FileReader();
    reader.onload = () => onPasteImage?.(String(reader.result || ''));
    reader.readAsDataURL(imageFile);
  };

  return html`
    <main class="" onPaste=${handlePaste}>
      ${!blocks.length && html`<${ScratchpadEmptyState} onAddBlock=${() => onAddBlock(null, 'paragraph')} />`}
      ${blocks.map((block, index) => html`
        <${ScratchpadBlockRow}
          key=${block.id}
          block=${block}
          index=${index}
          isFirst=${index === 0}
          isLast=${index === blocks.length - 1}
          ...${props}
        />
      `)}
      ${!!blocks.length && html`
        <button type="button" class="" onClick=${() => onAddBlock(null, 'paragraph')} title="Agregar bloque al final de la nota">
          <${Icon} name="plus" size=${13}/> Agregar bloque
        </button>
      `}
    </main>
  `;
}

// preact core (sin /compat) no trae memo() -- esta es la implementacion de
// preact/compat (mismo autor, MIT), copiada aca para no sumar una
// dependencia nueva solo por esto. Usa preact.h, que ya esta global (boot.js
// lo usa para bindear "html").
function memo(Component, comparer) {
  function shouldUpdate(nextProps) { return !comparer(this.props, nextProps); }
  function Memoed(props) {
    this.shouldComponentUpdate = shouldUpdate;
    return preact.h(Component, props);
  }
  Memoed.prototype.isReactComponent = true;
  return Memoed;
}

// Sin esto, tipear en UNA nota de 1700+ lineas (varios cientos de bloques)
// re-ejecuta el render de TODOS los bloques en cada tecla, no solo el que
// tocaste -- blocks.map(...) siempre crea vnodes nuevos. Los bloques no
// tocados mantienen la misma referencia de `block` (ver normalizeBlock /
// updateScratchpadBlock), asi que comparar por referencia alcanza para
// saltear el 99% de las filas. Los handlers (onTextChange, onKeyDown, etc)
// quedan afuera de la comparacion a proposito: son dispatchers estables que
// reciben block.id como argumento, no lo cierran por closure -- su
// identidad cambia cada render pero su comportamiento no.
let blockHeaderDrag = null;
let blockHeaderDragListenersInstalled = false;

function clearBlockHeaderDropMarks() {
  document.querySelectorAll?.('.sp-block-row.is-block-dragging, .sp-block-row.is-block-drop-before, .sp-block-row.is-block-drop-after').forEach((row) => {
    row.classList.remove('is-block-dragging', 'is-block-drop-before', 'is-block-drop-after');
  });
}

function updateBlockHeaderDrag(clientY) {
  const drag = blockHeaderDrag;
  if (!drag) return;
  drag.clientY = clientY;
  const editor = document.querySelector('.sp-editor');
  const draggedRow = editor?.querySelector(`.sp-block-row[data-block-id="${drag.blockId}"]`);
  if (!editor || !draggedRow) return;

  if (!drag.moved) {
    if (Math.abs(clientY - drag.startY) < 5) return;
    drag.moved = true;
    draggedRow.classList.add('is-block-dragging');
    document.body.classList.add('sp-is-block-dragging');
  }

  const rows = [...editor.querySelectorAll(':scope > .sp-block-row')];
  const from = rows.indexOf(draggedRow);
  if (from < 0) return;

  // Calculamos la posición FINAL como si el bloque arrastrado se quitara
  // primero del array. Así, después de moverlo, el mismo puntero produce la
  // misma posición y no aparece el rebote A<->B entre dos bloques.
  const others = rows.filter(row => row !== draggedRow);
  let to = 0;
  for (const row of others) {
    const rect = row.getBoundingClientRect();
    const middle = rect.top + rect.height / 2;
    if (clientY > middle) to += 1;
    else break;
  }

  drag.from = from;
  drag.to = to;
  clearBlockHeaderDropMarks();
  draggedRow.classList.add('is-block-dragging');
  if (to === from) return;

  const target = to < from ? others[to] : others[to - 1];
  if (target) target.classList.add(to < from ? 'is-block-drop-before' : 'is-block-drop-after');
}

function installBlockHeaderDragListeners() {
  if (blockHeaderDragListenersInstalled || typeof document === 'undefined') return;
  blockHeaderDragListenersInstalled = true;

  document.addEventListener('pointermove', (e) => {
    if (!blockHeaderDrag || e.pointerId !== blockHeaderDrag.pointerId || (e.buttons & 1) !== 1) return;
    if (blockHeaderDrag.moved || Math.abs(e.clientY - blockHeaderDrag.startY) >= 5) e.preventDefault();
    updateBlockHeaderDrag(e.clientY);
  }, { passive: false });

  const finish = (e) => {
    const drag = blockHeaderDrag;
    if (!drag || (e?.pointerId != null && e.pointerId !== drag.pointerId)) return;
    const moved = drag.moved;
    const shouldCommit = e?.type !== 'pointercancel'
      && moved
      && Number.isFinite(drag.from)
      && Number.isFinite(drag.to)
      && drag.from !== drag.to;
    clearBlockHeaderDropMarks();
    document.body.classList.remove('sp-is-block-dragging');
    blockHeaderDrag = null;
    if (shouldCommit) drag.onMoveBlock?.(drag.blockId, drag.to - drag.from);
    if (moved) {
      try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
    }
  };
  document.addEventListener('pointerup', finish, true);
  document.addEventListener('pointercancel', finish, true);

  // La rueda NO se cancela: .sp-doc-scroll conserva su scroll nativo.
  // Además, si el usuario mantiene clic en la cabecera y usa SOLO la rueda
  // (sin mover antes el ratón), la primera rueda activa el drag igualmente.
  document.addEventListener('wheel', () => {
    const drag = blockHeaderDrag;
    if (!drag) return;
    if (!drag.moved) {
      drag.moved = true;
      const row = document.querySelector(`.sp-block-row[data-block-id="${drag.blockId}"]`);
      row?.classList.add('is-block-dragging');
      document.body.classList.add('sp-is-block-dragging');
    }
    requestAnimationFrame(() => blockHeaderDrag && updateBlockHeaderDrag(blockHeaderDrag.clientY));
  }, { passive: true });
}

function beginBlockHeaderDrag(e, blockId, onMoveBlock) {
  if (e.button !== 0) return;
  if (e.target?.closest?.('button, input, select, textarea, a, [role="button"], .floating-menu')) return;
  const head = e.currentTarget;
  const row = head?.closest?.('.sp-block-row');
  if (!row || !blockId || typeof onMoveBlock !== 'function') return;
  installBlockHeaderDragListeners();
  blockHeaderDrag = {
    blockId,
    onMoveBlock,
    pointerId: e.pointerId,
    startY: e.clientY,
    clientY: e.clientY,
    moved: false,
    from: null,
    to: null,
  };
}

function blockRowPropsEqual(prev, next) {
  if (prev.block !== next.block) return false;
  if (prev.index !== next.index) return false;
  if (prev.isFirst !== next.isFirst || prev.isLast !== next.isLast) return false;
  if (prev.commands !== next.commands) return false;
  if (!!prev.notebookBusy !== !!next.notebookBusy) return false;
  if (!!prev.notebookStopping !== !!next.notebookStopping) return false;
  const prevRunning = prev.notebookRunningBlockId === prev.block.id;
  const nextRunning = next.notebookRunningBlockId === next.block.id;
  if (prevRunning !== nextRunning) return false;
  const prevOpen = prev.slash?.blockId === prev.block.id;
  const nextOpen = next.slash?.blockId === next.block.id;
  if (prevOpen !== nextOpen) return false;
  if (prevOpen && (prev.slash?.query !== next.slash?.query || prev.slash?.index !== next.slash?.index)) return false;
  return true;
}

function ScratchpadBlockRowImpl({
  block,
  index,
  isFirst,
  isLast,
  slash,
  commands = SCRATCHPAD_COMMANDS,
  onTextChange,
  onToggleTodo,
  onToggleOpen,
  onChildrenTextChange,
  onPatchBlock,
  onKeyDown,
  onFocusBlock,
  onSlashQuery,
  onSlashPick,
  onSlashHover,
  onAddBlock,
  onDeleteBlock,
  onDuplicateBlock,
  onMoveBlock,
  onTransformBlock,
  onTableRows,
  onBoardColumns,
  onSaveBlock,
  onCopyBlock,
  onPasteBlock,
  onClearBlock,
  onExpandBlock,
  onNormalizeBlock,
  onOpenCanvas,
  onNotebookAdvance,
  onNotebookRunCell,
  onNotebookRunFromHere,
  onNotebookStop,
  notebookBusy,
  notebookStopping,
  notebookRunningBlockId,
  onSendToPrompts,
  onImproveBlock,
}) {
  const rowClass = cx('sp-block-row', `is-${block.type}`, slash?.blockId === block.id && 'has-menu', block.collapsed && 'is-collapsed');
  const peekText = String(block.label || block.text || '').split('\n').find(Boolean)?.slice(0, 140) || 'Vacío';
  const editableClass = cx('sp-editable', block.type?.startsWith('heading') && block.type);
  const slashOpen = slash?.blockId === block.id;
  const slashMenu = useFloatingMenu({ anchor: 'below', matchWidth: true, openControlled: slashOpen, onRequestClose: () => onSlashQuery(null, '') });

  const handleTextInput = (e) => {
    autoSize(e.currentTarget);
    const text = inputText(e.currentTarget);
    onTextChange(block.id, text);
    if (text.startsWith('/')) onSlashQuery(block.id, text.slice(1));
    else onSlashQuery(null, '');
  };

  const typeLabel = commands.find(c => c.type === block.type)?.label ?? 'Text';

  return html`
    <div class=${rowClass} data-block-id=${block.id}>
      <div class="" onPointerDown=${(e) => beginBlockHeaderDrag(e, block.id, onMoveBlock)}>
        <button
          type="button"
          class=""
          title=${block.collapsed ? 'Expandir bloque' : 'Colapsar bloque'}
          aria-expanded=${!block.collapsed}
          onPointerDown=${(e) => e.stopPropagation()}
          onClick=${() => onPatchBlock(block.id, { collapsed: !block.collapsed })}
        >${block.collapsed ? '▸' : '▾'}</button>
        <span class="" aria-hidden="true" title=${`Bloque ${index + 1} — la IA lo referencia con este número`}>${index + 1}</span>
        <button
          type="button"
          class=""
          title="Ir al inicio de este bloque"
          onClick=${(e) => e.currentTarget.closest('.sp-block-row')?.scrollIntoView({ block: 'start', behavior: 'smooth' })}
        ><i class="" aria-hidden="true">${blockGlyph(block.type)}</i>${typeLabel}</button>
        <input
          class=""
          value=${block.label || ''}
          placeholder="Título del bloque"
          aria-label=${`Título del bloque ${index + 1}`}
          onInput=${(e) => onPatchBlock(block.id, { label: e.currentTarget.value })}
        />
        <${ScratchpadBlockToolbar}
          block=${block}
          isFirst=${isFirst}
          isLast=${isLast}
          commands=${commands}
          onAdd=${() => onAddBlock(block.id, 'paragraph')}
          onMoveUp=${() => onMoveBlock(block.id, -1)}
          onMoveDown=${() => onMoveBlock(block.id, 1)}
          onDuplicate=${() => onDuplicateBlock(block.id)}
          onDelete=${() => onDeleteBlock(block.id)}
          onTransform=${(type) => onTransformBlock(block.id, type)}
          onSave=${() => onSaveBlock?.(block)}
          onCopyContent=${() => onCopyBlock?.(block, index)}
          onPasteContent=${() => onPasteBlock?.(block)}
          onClearContent=${() => onClearBlock?.(block)}
          onExpand=${() => onExpandBlock?.(block)}
          onNormalize=${() => onNormalizeBlock?.(block)}
          onSendToPrompts=${onSendToPrompts ? () => onSendToPrompts(block) : null}
          onImprove=${onImproveBlock ? () => onImproveBlock(block) : null}
        />
      </div>
      ${block.collapsed && html`<button type="button" class="" onClick=${() => onPatchBlock(block.id, { collapsed: false })} title="Expandir bloque">${peekText}</button>`}
      <div class="" ref=${slashMenu.anchorRef}>
        ${renderBlockContent({
          block,
          editableClass,
          handleTextInput,
          onTextChange,
          onToggleTodo,
          onToggleOpen,
          onChildrenTextChange,
          onPatchBlock,
          onKeyDown,
          onFocusBlock,
          onSlashQuery,
          onTableRows,
          onBoardColumns,
          onOpenCanvas,
          onNotebookAdvance,
          onNotebookRunCell,
          onNotebookRunFromHere,
          onNotebookStop,
          notebookBusy,
          notebookStopping,
          notebookRunning: notebookRunningBlockId === block.id,
        })}
        ${slashOpen && html`
          <${ScratchpadSlashMenu}
            FloatingMenu=${slashMenu.FloatingMenu}
            query=${slash.query}
            commands=${commands}
            activeIndex=${slash.index || 0}
            onPick=${(type) => onSlashPick(block.id, type)}
            onHover=${(i) => onSlashHover?.(block.id, i)}
          />
        `}
      </div>
    </div>
  `;
}

export const ScratchpadBlockRow = memo(ScratchpadBlockRowImpl, blockRowPropsEqual);

function renderBlockContent(args) {
  const { block } = args;
  if (block.type === 'divider') return html`<hr class="" />`;
  if (block.type === 'code') return html`<${ScratchpadCodeBlock} ...${args} />`;
  if (block.type === 'image') return html`<${ScratchpadImageBlock} ...${args} />`;
  if (block.type === 'bookmark') return html`<${ScratchpadBookmarkBlock} ...${args} />`;
  if (block.type === 'callout') return html`<${ScratchpadCalloutBlock} ...${args} />`;
  if (block.type === 'toggle') return html`<${ScratchpadToggleBlock} ...${args} />`;
  if (block.type === 'mini_table') return html`<${ScratchpadCollectionTable} block=${block} onRows=${args.onTableRows} />`;
  if (block.type === 'mini_kanban') return html`<${ScratchpadCollectionBoard} block=${block} onColumns=${args.onBoardColumns} />`;
  if (block.type === 'form_field') return html`<${ScratchpadFormFieldBlock} block=${block} onTextChange=${args.onTextChange} onPatchBlock=${args.onPatchBlock} onFocusBlock=${args.onFocusBlock} />`;
  if (block.type === 'drawing') return html`<${ScratchpadDrawingBlock} block=${block} onTextChange=${args.onTextChange} onPatchBlock=${args.onPatchBlock} onFocusBlock=${args.onFocusBlock} />`;
  if (block.type === 'todo') {
    return html`<${ScratchpadTodoListBlock} ...${args} />`;
  }
  if (block.type === 'quote') return html`<blockquote class=""><${ScratchpadBulletListBlock} ...${args} variant="plain" placeholder="Quote" /></blockquote>`;
  if (block.type === 'bullet') return html`<${ScratchpadBulletListBlock} ...${args} />`;
  return html`<${ScratchpadBulletListBlock} ...${args} variant="plain" placeholder="Type / for blocks" />`;
}

function splitListLines(text) {
  const lines = String(text || '').split('\n');
  return lines.length ? lines : [''];
}

// LIST_SOFT_BREAK (U+2028, ver list-keys.js) vive SOLO en block.text (storage).
// El <textarea> nunca lo ve: displayText()/toStorageText() lo convierten de y
// hacia "\n" real en el borde DOM (EditableWithGutter, commitEditable) -- un
// <textarea> no renderiza U+2028 como salto de linea, se ve\u00eda como un hueco
// invisible en vez de partir la fila.

// UN textarea por bloque (no uno por fila). Las filas viven como "\n" dentro
// del value -- así Ctrl+A, selección con mouse cruzando filas, Tab y el undo
// nativo funcionan como en cualquier editor, sin espejo de tipografía. El
// gutter (numeral / viñeta) y la selección por numeral se dibujan encima con
// EditableWithGutter. Enter = fila nueva DENTRO del bloque, Shift+Enter = salto
// suave en la fila, Ctrl+Enter = bloque nuevo (handler general).
export function ScratchpadBulletListBlock({
  block, variant = 'bullet', editableClass = 'sp-editable', placeholder = 'List item',
  onTextChange, onKeyDown, onFocusBlock, onSlashQuery,
}) {
  const handleTextInput = (e) => {
    autoSize(e.currentTarget);
    const value = e.currentTarget.value; // display -> storage (ver list-keys.js)
    const next = toStorageText(value, currentBlockText(block));
    setLiveBlockText(block.id, next);
    onTextChange(block.id, next);
    if (onSlashQuery) {
      if (value.startsWith('/')) onSlashQuery(block.id, value.slice(1));
      else onSlashQuery(null, '');
    }
  };
  return html`<${EditableWithGutter}
    block=${block}
    editableClass=${cx(editableClass, 'sp-list-editable')}
    wrapClass=${variant === 'bullet' ? 'sp-bullet-list' : 'sp-text-list'}
    marker=${variant === 'bullet' ? 'bullet' : 'number'}
    gutterAlways=${true}
    listKeys=${true}
    handleTextInput=${handleTextInput}
    onTextChange=${onTextChange}
    onKeyDown=${onKeyDown}
    onFocusBlock=${onFocusBlock}
    placeholder=${placeholder}
  />`;
}

export function ScratchpadTodoListBlock({ block, onTextChange, onToggleTodo, onPatchBlock, onKeyDown, onFocusBlock }) {
  const items = splitListLines(block.text);
  const checkedItems = Array.isArray(block.checkedItems) ? block.checkedItems : [];
  const todoNotes = Array.isArray(block.todoNotes) ? block.todoNotes : [];
  const [openNote, setOpenNote] = useState(null);

  const handleTextInput = (e) => {
    autoSize(e.currentTarget);
    const next = toStorageText(e.currentTarget.value, currentBlockText(block));
    setLiveBlockText(block.id, next);
    onTextChange(block.id, next);
  };
  const patchNote = (index, note) => {
    const next = [...todoNotes];
    while (next.length <= index) next.push('');
    next[index] = String(note || '').slice(0, 4000);
    onPatchBlock(block.id, { todoNotes: next });
  };

  return html`
    <div class="sp-todo-list">
      <${EditableWithGutter}
        block=${block}
        editableClass="sp-editable sp-list-editable"
        wrapClass="sp-text-list"
        marker="check"
        gutterAlways=${true}
        listKeys=${true}
        checkedItems=${checkedItems}
        fallbackChecked=${!!block.checked}
        noteFlags=${items.map((_, i) => !!todoNotes[i])}
        onToggleItem=${(i, checked) => onToggleTodo(block, i, checked)}
        onItemNote=${(i) => setOpenNote(openNote === i ? null : i)}
        handleTextInput=${handleTextInput}
        onTextChange=${onTextChange}
        onKeyDown=${onKeyDown}
        onFocusBlock=${onFocusBlock}
        placeholder="Task"
      />
      ${openNote != null && openNote < items.length && html`
        <div class="">
          <span class="">Nota · tarea ${openNote + 1}</span>
          <textarea
            class=""
            rows="2"
            placeholder="Nota o recordatorio de esta tarea"
            value=${todoNotes[openNote] || ''}
            onInput=${(e) => patchNote(openNote, e.currentTarget.value)}
          ></textarea>
          <button type="button" class="au-button" onClick=${() => setOpenNote(null)}>Cerrar</button>
        </div>
      `}
    </div>
  `;
}

// Mide donde arranca cada linea (separada por "\n") DENTRO del textarea
// real, usando un div espejo con la misma tipografia/padding -- necesario
// porque una linea larga se envuelve visualmente en varias filas de
// pantalla, asi que "altura de linea * indice" no alcanza para ubicar el
// numero correcto.
function useLineTops(elRef, text) {
  const [tops, setTops] = useState([]);
  const mirrorRef = useRef(null);
  const textRef = useRef(text);
  textRef.current = text;
  useLayoutEffect(() => () => mirrorRef.current?.remove(), []);

  // Extraida a funcion (no solo cuerpo de effect) para poder re-medir tanto
  // cuando cambia el texto como cuando cambia el ANCHO del textarea (panel
  // angosto -> mas wrap -> filas mas altas). Sin el ResizeObserver de abajo,
  // el ancho del mirror quedaba fijo en el que tenia la ULTIMA vez que
  // cambio el texto: al angostar el panel sin tocar el texto, el textarea
  // real envuelve mas pero los "top" quedaban calculados con el ancho viejo
  // (menos wrap), y el numeral de cada fila se iba desalineando cada vez mas
  // hacia arriba respecto al parrafo real al que pertenece.
  const measure = () => {
    const el = elRef.current;
    const lines = String(textRef.current || '').split('\n');
    if (!el || lines.length < 2) { setTops([]); return; }
    // Un solo div espejo reusado (no crear/destruir del document.body en
    // cada tecla) -- y las N filas se escriben TODAS antes de leer ningun
    // offsetTop, para forzar un solo reflow en vez de uno por linea
    // (append + offsetTop intercalados = layout thrashing clasico).
    let mirror = mirrorRef.current;
    if (!mirror) {
      mirror = document.createElement('div');
      // top/left explicitos: un position:absolute SIN esto cae en su
      // "posicion estatica" (donde iria en flujo normal) -- como es hijo
      // directo de <body>, eso lo dejaba empujando ~500px de alto extra al
      // final del documento (scroll fantasma, header empujado fuera de
      // vista al cambiar de superficie). Sacado del flujo del todo.
      mirror.style.cssText = 'position:absolute;top:0;left:-99999px;visibility:hidden;height:auto;pointer-events:none;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:break-word;';
      document.body.appendChild(mirror);
      mirrorRef.current = mirror;
    }
    const cs = getComputedStyle(el);
    mirror.style.width = `${el.clientWidth}px`;
    mirror.style.font = cs.font;
    mirror.style.letterSpacing = cs.letterSpacing;
    mirror.style.padding = cs.padding;
    mirror.style.borderWidth = cs.borderWidth;
    mirror.style.borderStyle = 'solid';
    mirror.style.borderColor = 'transparent';
    mirror.style.boxSizing = cs.boxSizing;
    mirror.style.lineHeight = cs.lineHeight;
    mirror.textContent = '';
    const rows = lines.map((line) => {
      const row = document.createElement('div');
      // displayText(): un salto suave dentro del item es "\n" real en el
      // textarea de verdad -- si el espejo lo dejara como esta en storage
      // (invisible) mediria una fila de menos y el numeral de todo lo que
      // sigue quedaria mas arriba de lo que corresponde.
      //
      // Un "\n" al FINAL del texto de la fila (item que termina en salto
      // suave, ej. Shift+Enter justo antes del siguiente item real) tiene
      // el mismo problema pero el <div> del espejo lo ignora aunque no este
      // vacio: un <textarea> real SIEMPRE cuenta esa ultima linea en blanco
      // como fila propia (confirmado midiendo "x\n" -> textarea mas alto
      // que el div con white-space:pre-wrap), pero un <div> con
      // textContent terminado en "\n" no la reserva. El ​ ancla esa
      // fila vacia trailing para que el espejo la mida igual que el
      // textarea real -- sin esto, todo lo que sigue a un item que termina
      // en salto suave queda una fila mas arriba de lo que corresponde.
      const display = displayText(line);
      row.textContent = display ? (display.endsWith('\n') ? display + '​' : display) : '​';
      mirror.appendChild(row);
      return row;
    });
    setTops(rows.map((row) => row.offsetTop));
  };

  useLayoutEffect(measure, [text, elRef.current]);

  useEffect(() => {
    const el = elRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [elRef.current]);

  return tops;
}

// --- Selección de filas por el numeral del gutter ------------------------
// Nativa: se selecciona el rango DENTRO del propio textarea. Sin capa espejo
// -> cero desalineación. Ctrl+C/X/V, Supr y el menú contextual operan sobre
// esa selección nativa.
let gutterDrag = null; // { ta, block, wrapper, anchor }
let gutterListenersInstalled = false;

function selectLines(ta, text, a, b) {
  if (!ta) return;
  const { start, end } = lineRangeSpan(text, a, b);
  ta.focus({ preventScroll: true });
  try { ta.setSelectionRange(start, end); } catch {}
}

function gutterLineAt(wrapper, clientY) {
  const spans = [...(wrapper?.querySelectorAll('.sp-line-gutter [data-line-index]') || [])];
  let best = 0;
  let bestD = Infinity;
  for (const sp of spans) {
    const r = sp.getBoundingClientRect();
    const d = Math.abs(clientY - (r.top + r.height / 2));
    if (d < bestD) { bestD = d; best = Number(sp.dataset.lineIndex) || 0; }
  }
  return best;
}

function installGutterListeners() {
  if (gutterListenersInstalled || typeof document === 'undefined') return;
  gutterListenersInstalled = true;
  document.addEventListener('pointermove', (e) => {
    if (!gutterDrag || (e.buttons & 1) !== 1) return;
    e.preventDefault();
    selectLines(gutterDrag.ta, gutterDrag.block.text, gutterDrag.anchor, gutterLineAt(gutterDrag.wrapper, e.clientY));
  }, { passive: false });
  const end = () => { gutterDrag = null; };
  document.addEventListener('pointerup', end, true);
  document.addEventListener('pointercancel', end, true);
}

function beginGutterLineSelection(e, wrapper, ta, block) {
  if (e.button !== 0 || !ta || !wrapper) return;
  e.preventDefault();
  e.stopPropagation();
  installGutterListeners();
  const anchor = gutterLineAt(wrapper, e.clientY);
  gutterDrag = { ta, block, wrapper, anchor };
  try { ta.setPointerCapture?.(e.pointerId); } catch {}
  selectLines(ta, block.text, anchor, anchor);
}

// Menú contextual sobre la selección NATIVA del textarea (o la fila del caret
// si no hay selección). `todo` mantiene checkedItems/todoNotes alineados.
function useTextLineSelectionMenu(block, onTextChange, taRef, todo = false) {
  const [menu, setMenu] = useState(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e) => { if (!e?.target?.closest?.('.sp-list-context-menu')) setMenu(null); };
    const onKey = (e) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [menu]);

  // Contenido SIEMPRE de block.text (storage): ta.value esta en forma display
  // (ver EditableWithGutter) y un salto suave ahi se ve como "\n" -- lo
  // confundiria con un item nuevo real al recortar/pegar la seleccion.
  const sel = () => {
    const ta = taRef.current;
    if (!ta) return null;
    const text = String(block.text || '');
    let s = ta.selectionStart;
    let e = ta.selectionEnd;
    if (s === e) {
      const sp = lineSpan(text, itemIndexAt(text, s));
      s = sp.start;
      e = sp.end;
    }
    return { ta, text, s, e, from: itemIndexAt(text, s), to: itemIndexAt(text, Math.max(s, e - 1)) };
  };

  const todoPatch = (at, del, ins) => (todo ? spliceTodoArrays(block, at, del, ins) : undefined);

  const copy = () => {
    const c = sel();
    if (!c) return Promise.resolve();
    // Copia limpia: seleccion manual o menu de clic derecho nunca llevan
    // numeral de fila -- eso es exclusivo del boton copiar del bloque y
    // del gutter de numerales, que no pasan por aca.
    const txt = c.text.slice(c.s, c.e).replace(/\n$/, '');
    return copiarTexto(txt);
  };
  const replaceSel = (repl) => {
    const c = sel();
    if (!c) return;
    checkpointScratchpadUndo();
    const insertLines = repl == null || repl === '' ? 0 : String(repl).split('\n').length;
    const v = c.text.slice(0, c.s) + (repl ?? '') + c.text.slice(c.e);
    onTextChange(block.id, v || '', todoPatch(c.from, c.to - c.from + 1, insertLines));
  };
  const duplicate = () => {
    const c = sel();
    if (!c) return;
    checkpointScratchpadUndo();
    let chunk = c.text.slice(c.s, c.e);
    if (!chunk.endsWith('\n')) chunk += '\n';
    const v = c.text.slice(0, c.e) + chunk + c.text.slice(c.e);
    onTextChange(block.id, v, todoPatch(c.to + 1, 0, c.to - c.from + 1));
  };

  const open = (e) => {
    const ta = taRef.current;
    if (ta && ta.selectionStart === ta.selectionEnd) {
      const i = gutterLineAt(e.currentTarget, e.clientY);
      selectLines(ta, block.text, i, i);
    }
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      x: Math.min(e.clientX, Math.max(8, window.innerWidth - 210)),
      y: Math.min(e.clientY, Math.max(8, window.innerHeight - 250)),
    });
  };
  const act = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); setMenu(null); fn(); };

  const node = menu && html`
    <div class="" style=${{ left: `${menu.x}px`, top: `${menu.y}px` }} onPointerDown=${(e) => e.stopPropagation()}>
      <button type="button" onClick=${act(() => copy())}>Copiar <kbd>Ctrl+C</kbd></button>
      <button type="button" onClick=${act(() => copy().finally(() => replaceSel(null)))}>Cortar <kbd>Ctrl+X</kbd></button>
      <button type="button" onClick=${act(() => leerTexto().then(t => replaceSel(t || '')))}>Pegar reemplazando <kbd>Ctrl+V</kbd></button>
      <div class=""></div>
      <button type="button" onClick=${act(duplicate)}>Duplicar filas</button>
      <button type="button" onClick=${act(() => { const ta = taRef.current; if (ta) selectLines(ta, block.text, 0, String(block.text || '').split('\n').length - 1); })}>Seleccionar todas las filas</button>
      <div class=""></div>
      <button type="button" class="is-danger" onClick=${act(() => replaceSel(null))}>Eliminar <kbd>Del</kbd></button>
    </div>
  `;

  return { open, node };
}

// Escribe el nuevo value en el textarea de forma imperativa ANTES del
// re-render controlado (así el caret queda donde toca de inmediato) y avisa al
// doc. El re-render produce el mismo value -> Preact no pelea el caret.
// `value` es SIEMPRE storage (con LIST_SOFT_BREAK) -- lo que se persiste via
// onTextChange. El DOM (ta.value) recibe la version display (salto suave ->
// "\n" real) para que se vea partido apenas se tipea, sin esperar al re-render
// controlado del value= de React/Preact.
function commitEditable(ref, onTextChange, blockId, value, selStart, selEnd = selStart, extraPatch) {
  setLiveBlockText(blockId, value);
  const ta = ref.current;
  if (ta) {
    ta.value = displayText(value);
    try { ta.setSelectionRange(selStart, selEnd); } catch {}
    autoSize(ta);
  }
  onTextChange(blockId, value, extraPatch);
}

// Teclas de "modelo de filas" para el textarea único. Devuelve true si la
// consumió; false = que la maneje el handler general del bloque. `todo` = true
// mantiene checkedItems/todoNotes alineados con los items.
function editableListKeyDown(e, block, ref, onTextChange, onKeyDown, todo = false) {
  const ta = e.currentTarget;
  const mod = e.ctrlKey || e.metaKey;
  const slashOpen = ta.closest?.('.sp-block-row')?.classList.contains('has-menu');
  // block.text es un prop cerrado en el ultimo render de esta fila -- si el
  // usuario encadena Shift+Enter + Shift+Enter + Enter mas rapido de lo que
  // Preact re-renderiza entre cada tecla, este handler ve una copia VIEJA de
  // block.text mientras ta.selectionStart/End ya reflejan el caret ACTUAL
  // (el DOM real, siempre al dia). Insertar el "\n" contra el texto viejo con
  // un offset del texto nuevo corta el parrafo un renglon adelantado -- el
  // numeral de fila terminaba desalineado, no por medicion sino por esto.
  // toStorageText reconstruye el storage real a partir del value del DOM
  // (siempre fresco), preservando los saltos suaves ya existentes.
  const text = toStorageText(ta.value, currentBlockText(block));
  const s = ta.selectionStart;
  const en = ta.selectionEnd;

  if (e.key === 'Tab' && !mod && !e.altKey) {
    e.preventDefault();
    const next = applyBlockIndent(text, s, en, e.shiftKey);
    checkpointScratchpadUndo();
    commitEditable(ref, onTextChange, block.id, next.value, next.start, next.end);
    return true;
  }

  if (e.key === 'Enter' && e.shiftKey && !mod) {
    e.preventDefault();
    const r = insertAtCaret(text, s, en, LIST_SOFT_BREAK);
    commitEditable(ref, onTextChange, block.id, r.value, r.caret);
    return true;
  }

  if (e.key === 'Enter' && !e.shiftKey && !mod) {
    // Menú "/" abierto o bloque vacío -> lo maneja el general (elige tipo /
    // convierte a párrafo / divide bloque).
    if (slashOpen || !text.trim()) return false;
    e.preventDefault();
    const r = insertAtCaret(text, s, en, '\n');
    // El item nuevo (la cola) queda en k+1; su check/nota arranca vacío.
    const patch = todo ? spliceTodoArrays(block, itemIndexAt(text, s) + 1, 0, 1) : undefined;
    checkpointScratchpadUndo();
    commitEditable(ref, onTextChange, block.id, r.value, r.caret, r.caret, patch);
    return true;
  }

  // Backspace/Delete justo al lado de un salto de linea (duro '\n' o suave
  // LIST_SOFT_BREAK) se maneja SIEMPRE explicito, para todo tipo de bloque
  // con listKeys -- no solo tarea. Dejarlo caer al Backspace nativo del
  // navegador + el diff de toStorageText() es lo que rompia: en display
  // ambos tipos de salto se ven como "\n", y si el salto ADYACENTE tambien
  // es "\n" (soft break pegado a un salto duro real, ej. justo despues de
  // un Shift+Enter sin texto en medio), el diff por prefijo/sufijo no
  // puede distinguir CUAL de los dos "\n" desaparecio -- elige el corte
  // equivocado y dos items reales terminan fusionados en uno solo con un
  // salto suave donde debia seguir habiendo un salto duro. Aca se sabe el
  // indice exacto por caret, sin ambiguedad posible.
  if (s === en) {
    if (e.key === 'Backspace' && s > 0) {
      const prevChar = text[s - 1];
      if (prevChar === '\n' || prevChar === LIST_SOFT_BREAK) {
        e.preventDefault();
        const isHardBreak = prevChar === '\n';
        const value = text.slice(0, s - 1) + text.slice(s);
        const patch = todo && isHardBreak ? spliceTodoArrays(block, itemIndexAt(text, s), 1, 0) : undefined;
        checkpointScratchpadUndo();
        commitEditable(ref, onTextChange, block.id, value, s - 1, s - 1, patch);
        return true;
      }
    }
    if (e.key === 'Delete') {
      const nextChar = text[s];
      if (nextChar === '\n' || nextChar === LIST_SOFT_BREAK) {
        e.preventDefault();
        const isHardBreak = nextChar === '\n';
        const value = text.slice(0, s) + text.slice(s + 1);
        const patch = todo && isHardBreak ? spliceTodoArrays(block, itemIndexAt(text, s) + 1, 1, 0) : undefined;
        checkpointScratchpadUndo();
        commitEditable(ref, onTextChange, block.id, value, s, s, patch);
        return true;
      }
    }
  }

  return false;
}

// El numeral de fila va SIEMPRE (para poder direccionar/seleccionar/copiar
// cualquier fila igual en todos los tipos de bloque -- ver .is-bullet en el
// CSS para la viñeta, que se dibuja aparte con ::before sin reemplazar el
// numero).
function gutterMark(marker, i) {
  return String(i + 1);
}

// Editor de bloque de texto con gutter: UN textarea, las filas viven como "\n"
// dentro del value. El gutter (numeral / viñeta / checkbox) se dibuja encima,
// posicionado por useLineTops. La selección por numeral es nativa del textarea.
function EditableWithGutter({
  block, editableClass, handleTextInput, onTextChange, onKeyDown, onFocusBlock,
  placeholder, wrapClass = '', listKeys = false, marker = 'number',
  gutterAlways = false, checkedItems = null, fallbackChecked = false,
  noteFlags = null, onToggleItem = null, onItemNote = null,
}) {
  const ref = useRef(null);
  const wrapperRef = useRef(null);
  const liveText = currentBlockText(block);
  const tops = useLineTops(ref, liveText);
  const lines = liveText.split('\n');
  const isCheck = marker === 'check';
  const hasGutter = tops.length >= 2 || (gutterAlways && lines.length >= 1);
  const rowTops = tops.length ? tops : lines.map(() => 0);
  const selectionMenu = useTextLineSelectionMenu(block, onTextChange, ref, isCheck);
  // El numeral ya no es un span con pointer-events propio (ver CSS): si lo
  // fuera, un clic con el boton medio ahi (pegar seleccion primaria de X11 en
  // Linux) quedaria atrapado por ese span -- que no es editable, asi que el
  // navegador nunca hace el paste nativo. En cambio se detecta la franja del
  // gutter por coordenadas ACA, solo para boton izquierdo (arrastre de
  // seleccion de filas); cualquier otro boton cae directo al textarea de
  // abajo, que si es editable y maneja su propio paste/menu nativos.
  const onWrapPointerDown = (e) => {
    if (!hasGutter || e.button !== 0) return;
    if (e.target?.closest?.('.sp-list-check, .sp-todo-note-toggle, .sp-row-action')) return;
    const wrapper = wrapperRef.current;
    const rect = wrapper?.getBoundingClientRect();
    if (!rect || e.clientX - rect.left > (isCheck ? 40 : 28)) return;
    beginGutterLineSelection(e, wrapper, ref.current, block);
  };
  // Ctrl+C nativo (sin pasar por el menu contextual): si la seleccion cubre
  // filas completas -- como deja la seleccion por numeral -- reescribe el
  // portapapeles con el prefijo md del bloque ("- [x] ", "- ", "> ") y el
  // numero de fila; una seleccion parcial de texto queda intacta.
  const handleKeyDown = (e) => {
    if (listKeys && editableListKeyDown(e, block, ref, onTextChange, onKeyDown, isCheck)) return;
    onKeyDown?.(e, block);
  };

  // Copiar/pegar de una sola fila -- afecta solo esa linea, texto limpio
  // sin numeral (igual criterio que la copia manual/clic derecho). Un solo
  // boton "..." por fila abre un submenu flotante -- dos iconos fijos ahi
  // rompian el flex del gutter derecho y se cruzaban con el texto.
  const rowCopy = async (i) => {
    const text = currentBlockText(block);
    const sp = lineSpan(text, i);
    const raw = text.slice(sp.start, sp.end);
    await copiarTexto(raw.endsWith('\n') ? raw.slice(0, -1) : raw);
  };
  const rowPaste = async (i) => {
    const clip = await leerTexto();
    if (clip == null) return;
    const text = currentBlockText(block);
    const sp = lineSpan(text, i);
    const hasNL = sp.end > sp.start && text[sp.end - 1] === '\n';
    const contentEnd = hasNL ? sp.end - 1 : sp.end;
    checkpointScratchpadUndo();
    const value = text.slice(0, sp.start) + clip + text.slice(contentEnd);
    const patch = isCheck ? spliceTodoArrays(block, i, 1, String(clip).split('\n').length) : undefined;
    commitEditable(ref, onTextChange, block.id, value, sp.start, sp.start + String(clip).length, patch);
  };

  const [rowMenu, setRowMenu] = useState(null); // {i, x, y}
  useEffect(() => {
    if (!rowMenu) return;
    const onDown = (e) => { if (!e.target?.closest?.('.sp-row-menu')) setRowMenu(null); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [rowMenu]);
  const openRowMenu = (i) => (e) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setRowMenu(m => (m?.i === i ? null : { i, x: r.left, y: r.bottom + 4 }));
  };
  const rowMenuAct = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); setRowMenu(null); fn(); };

  return html`
    <div ref=${wrapperRef} class=${cx('sp-editable-wrap', hasGutter && 'has-gutter', isCheck && 'has-check-gutter', wrapClass)} onContextMenu=${selectionMenu.open} onPointerDown=${onWrapPointerDown}>
      ${hasGutter && html`
        <div class=${cx('sp-line-gutter', marker === 'bullet' && 'is-bullet', isCheck && 'is-check')} aria-hidden=${isCheck ? 'false' : 'true'}>
          ${rowTops.map((top, i) => isCheck
            ? html`<span key=${i} class="" style=${`top:${top}px`}>
                <span class="" data-line-index=${i}
                  title="Seleccionar esta fila (arrastrá para varias)">${i + 1}</span>
                <input type="checkbox" class=""
                  checked=${!!(checkedItems?.[i] ?? fallbackChecked)}
                  onChange=${(e) => onToggleItem?.(i, e.currentTarget.checked)} />
              </span>`
            : html`<span key=${i} data-line-index=${i} style=${`top:${top}px`}>${gutterMark(marker, i)}</span>`)}
        </div>
      `}
      ${hasGutter && html`
        <div class="">
          ${rowTops.map((top, i) => html`<span key=${i} class="" style=${`top:${top}px`}>
            ${onItemNote && html`<button type="button" tabindex="-1"
              class=${cx('sp-todo-note-toggle', noteFlags?.[i] && 'has-note')}
              title="Nota de esta tarea" onClick=${() => onItemNote(i)}>▤</button>`}
            <button type="button" tabindex="-1"
              class=${cx('sp-row-action', rowMenu?.i === i && 'is-active')}
              title="Copiar/pegar esta fila" onClick=${openRowMenu(i)}>⋯</button>
          </span>`)}
        </div>
      `}
      ${rowMenu && html`
        <div class="" style=${{ left: `${rowMenu.x}px`, top: `${rowMenu.y}px` }} onPointerDown=${(e) => e.stopPropagation()}>
          <button type="button" title="Copiar fila" onClick=${rowMenuAct(() => rowCopy(rowMenu.i))}><${Icon} name="copy" size=${13}/></button>
          <button type="button" title="Pegar en fila" onClick=${rowMenuAct(() => rowPaste(rowMenu.i))}><${Icon} name="clipboard" size=${13}/></button>
        </div>
      `}
      <textarea
        ref=${ref}
        class=${editableClass}
        spellcheck=${true}
        rows="1"
        data-placeholder=${placeholder}
        placeholder=${placeholder}
        value=${displayText(block.text || '')}
        onInput=${handleTextInput}
        onKeyDown=${handleKeyDown}
        onFocus=${() => onFocusBlock(block.id)}
      ></textarea>
      ${selectionMenu.node}
    </div>
  `;
}

export function ScratchpadBlockToolbar({
  block,
  isFirst,
  isLast,
  commands,
  onAdd,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onDelete,
  onTransform,
  onSave,
  onCopyContent,
  onPasteContent,
  onClearContent,
  onExpand,
  onNormalize,
  onSendToPrompts,
  onImprove,
}) {
  const typeMenu = useFloatingMenu({ anchor: 'below' });
  const currentLabel = commands.find(c => c.type === block.type)?.label ?? 'Text';

  // Al abrir, useFloatingMenu recien crea el div del portal DESPUES de este
  // primer render (su propio useEffect llama forceRender para volver a
  // renderizar y ahi si aparecen los botones) -- mandar el foco en este
  // mismo tick encontraba el DOM todavia vacio. setTimeout(...,0) espera a
  // que ese segundo render ya haya montado los botones.
  useEffect(() => {
    if (!typeMenu.open) return;
    const timer = setTimeout(() => {
      const el = document.querySelector('.sp-type-menu .sp-type-option.is-active')
        || document.querySelector('.sp-type-menu .sp-type-option');
      el?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [typeMenu.open]);

  const pickType = (type) => { onTransform(type); typeMenu.close(); typeMenu.anchorRef.current?.focus(); };

  function handleTypeOptionKeyDown(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...document.querySelectorAll('.sp-type-menu .sp-type-option')];
      const idx = items.indexOf(document.activeElement);
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      items[(idx + dir + items.length) % items.length]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      typeMenu.close();
      typeMenu.anchorRef.current?.focus();
    }
  }

  return html`
    <div class="aurora-hscroll">
      <button type="button" title="Insert block below" onClick=${onAdd}>+</button>
      <button type="button" title="Move up" disabled=${isFirst} onClick=${onMoveUp}>↑</button>
      <button type="button" title="Move down" disabled=${isLast} onClick=${onMoveDown}>↓</button>
      <button type="button" title="Duplicate" onClick=${onDuplicate}>⧉</button>
      <div class="">
        <button ref=${typeMenu.anchorRef} type="button" class="" onClick=${typeMenu.toggle}>
          ${currentLabel} ▾
        </button>
        <${typeMenu.FloatingMenu} class="">
          ${commands.map(cmd => html`
            <button
              type="button"
              key=${cmd.type}
              class=${cx('sp-type-option', cmd.type === block.type && 'is-active')}
              onMouseDown=${(e) => { e.preventDefault(); pickType(cmd.type); }}
              onClick=${() => pickType(cmd.type)}
              onKeyDown=${handleTypeOptionKeyDown}
            >${cmd.label}</button>
          `)}
        <//>
      </div>
      <button type="button" title="Normalizar espacios en blanco (limpia texto pegado antes de convertir)" onClick=${onNormalize}><${Icon} name="spark" size=${12}/></button>
      <button type="button" title="Convertir texto suelto en bloques (titulos, listas, citas...)" onClick=${onExpand}><${Icon} name="expand" size=${12}/></button>
      <span class="" aria-hidden="true"></span>
      ${onImprove && html`<button type="button" title="Mejorar este bloque con IA" onClick=${onImprove}><${Icon} name="spark" size=${12}/></button>`}
      ${onSendToPrompts && html`<button type="button" title="Mandar este bloque a la pestaña Prompts" onClick=${onSendToPrompts}><${Icon} name="link" size=${12}/></button>`}
      <button type="button" title="Guardar este bloque en el PC" onClick=${onSave}><${Icon} name="save" size=${12}/></button>
      <button type="button" title="Pegar del portapapeles en este bloque" onClick=${onPasteContent}><${Icon} name="clipboard" size=${12}/></button>
      <button type="button" title="Copiar este bloque" onClick=${onCopyContent}><${Icon} name="copy" size=${12}/></button>
      <button type="button" title="Vaciar este bloque" onClick=${onClearContent}><${Icon} name="trash" size=${12}/></button>
      <button type="button" title="Delete" onClick=${onDelete}>✕</button>
    </div>
  `;
}

// Comparte el mismo predicado con filterSlashCommands en scratchpad.js
// (ahi se usa para que flechas/Enter en el TEXTAREA -- no en el menu --
// sepan que item esta resaltado). Foco se queda siempre en el textarea
// donde se esta tipeando el query: moverlo al menu rompia el tipeo cada vez
// que el resultado pasaba de vacio a no-vacio.
export function filterSlashCommands(commands, query) {
  const q = String(query || '').trim().toLowerCase();
  return commands.filter(cmd => !q || cmd.label.toLowerCase().includes(q) || cmd.type.includes(q));
}

export function ScratchpadSlashMenu({ FloatingMenu, query = '', commands = SCRATCHPAD_COMMANDS, activeIndex = 0, onPick, onHover }) {
  // slice(0,8) escondia el resto de los tipos (Aviso, Desplegable, Imagen,
  // Enlace, Separador, Tabla, Tablero) con query vacia -- ya no hace falta:
  // el FloatingMenu tiene su propio scroll (max-height + overflow) para
  // listas largas, no necesita truncarse a mano.
  const filtered = filterSlashCommands(commands, query);
  return html`
    <${FloatingMenu} class="">
      ${filtered.map((cmd, i) => html`
        <button
          type="button"
          key=${cmd.type}
          class=${cx('sp-slash-item', i === activeIndex && 'is-active')}
          onMouseDown=${(e) => { e.preventDefault(); onPick(cmd.type); }}
          onMouseEnter=${() => onHover?.(i)}
        >
          <span>${cmd.label}</span>
          <small>${cmd.hint}</small>
        </button>
      `)}
      ${!filtered.length && html`<div class="">No blocks found</div>`}
    <//>
  `;
}

// Bloques con textarea multilinea propia (código, cuerpo de toggle): Enter y
// Shift+Enter son salto de línea nativo dentro del texto; sólo Ctrl/Cmd+Enter
// delega al handler general para crear un bloque nuevo, igual que el resto de
// los tipos.
function multilineBlockKeyDown(e, block, onKeyDown) {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onKeyDown?.(e, block);
}

function drawingFallback(rows = 16, columns = 36) {
  return Array.from({ length: rows }, () => '.'.repeat(columns)).join('\n');
}

function drawingValue(block) {
  const rows = Math.max(4, Math.min(80, Number(block.drawingRows) || 16));
  const columns = Math.max(8, Math.min(160, Number(block.drawingColumns) || 36));
  return String(block.text || '') || drawingFallback(rows, columns);
}

function nextDrawingCell(text, index, direction) {
  let cursor = index;
  while (cursor >= 0 && cursor < text.length && text[cursor] === '\n') cursor += direction;
  return Math.max(0, Math.min(text.length, cursor));
}

// Borde de la "racha" dibujada (celdas != "." y != "\n") contigua a `from`
// en la direccion dada -- Ctrl+Backspace/Ctrl+Delete se detienen ahi SIEMPRE:
// nunca cruzan ni pisan un punto, el punto es el piso de la grilla.
function drawingRunEdge(text, from, direction) {
  let i = from;
  if (direction < 0) {
    while (i > 0 && text[i - 1] !== '.' && text[i - 1] !== '\n') i--;
  } else {
    while (i < text.length && text[i] !== '.' && text[i] !== '\n') i++;
  }
  return i;
}

// Pizarra ASCII: cada pulsación sustituye la celda actual y avanza al punto
// siguiente en lugar de insertar/desplazar texto. Sigue siendo un textarea
// nativo (selección, flechas y copiar funcionan) y por eso no añade un motor
// gráfico ni una capa de renderizado costosa.
export function ScratchpadDrawingBlock({ block, onTextChange, onPatchBlock, onFocusBlock }) {
  const value = drawingValue(block);
  const gridRef = useRef(null);
  const blockRef = useRef(block);
  blockRef.current = block;

  // Autoajuste de la grilla al espacio real del bloque: mientras siga
  // "en blanco" (solo puntos, nada dibujado todavia) recalcula filas/columnas
  // cada vez que el contenedor cambia de tamaño, asi una pizarra nueva no
  // queda con medio bloque de espacio vacio a la derecha en un panel ancho.
  // Se detiene apenas hay una celda real escrita para no pisar un dibujo.
  //
  // El ancho de celda NO se puede sacar de el.scrollWidth/cols: como la
  // grilla siempre entra sin desbordar, scrollWidth === clientWidth (no hay
  // overflow que medir) y esa cuenta se cancelaba sola, devolviendo siempre
  // las mismas columnas de entrada por mas ancho que hubiera el bloque. Se
  // mide con un mirror oculto (mismo font/letter-spacing que el textarea)
  // el ancho real de un caracter monoespaciado.
  useEffect(() => {
    const el = gridRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const mirror = document.createElement('span');
    mirror.style.cssText = 'position:absolute;visibility:hidden;top:-9999px;left:-9999px;white-space:pre;';
    document.body.appendChild(mirror);
    const REF = 40;
    const fit = () => {
      const b = blockRef.current;
      if (b.text && !/^[.\n]*$/.test(b.text)) return;
      const cs = getComputedStyle(el);
      mirror.style.font = cs.font;
      mirror.style.letterSpacing = cs.letterSpacing;
      mirror.textContent = '.'.repeat(REF);
      const charW = mirror.getBoundingClientRect().width / REF;
      mirror.textContent = '.';
      const charH = mirror.getBoundingClientRect().height || parseFloat(cs.lineHeight) || 0;
      if (!charW || !charH) return;
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const cols = Math.max(8, Math.min(160, Number(b.drawingColumns) || 36));
      const rows = Math.max(4, Math.min(80, Number(b.drawingRows) || 16));
      const nextCols = Math.max(8, Math.min(160, Math.floor((el.clientWidth - padX) / charW)));
      const nextRows = Math.max(4, Math.min(80, Math.floor((el.clientHeight - padY) / charH)));
      if (nextCols !== cols || nextRows !== rows) {
        onPatchBlock?.(b.id, { drawingColumns: nextCols, drawingRows: nextRows, text: drawingFallback(nextRows, nextCols) });
      }
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => { ro.disconnect(); mirror.remove(); };
  }, [gridRef.current]);

  const write = (target, incoming) => {
    const raw = value;
    const chars = raw.split('');
    let cursor = nextDrawingCell(raw, target.selectionStart, 1);
    const end = Math.max(cursor, target.selectionEnd);
    for (const char of Array.from(String(incoming || '').replace(/[\r\n]/g, ''))) {
      cursor = nextDrawingCell(raw, cursor, 1);
      if (cursor >= chars.length) break;
      chars[cursor] = char;
      cursor += 1;
    }
    // Al reemplazar una selección, las celdas restantes vuelven a ser puntos
    // para que no quede texto oculto bajo una selección larga.
    for (let i = cursor; i < end; i++) if (chars[i] !== '\n') chars[i] = '.';
    const next = chars.join('');
    onTextChange(block.id, next);
    const selection = nextDrawingCell(next, cursor, 1);
    setTimeout(() => target.setSelectionRange?.(selection, selection), 0);
  };

  // Borrado (Backspace/Delete, con o sin Ctrl): SIEMPRE vuelve celdas a ".",
  // nunca las corre ni las elimina -- el ancho de fila de la grilla no puede
  // moverse. Si hay una seleccion real, se borra ESA (por eso "los puntos
  // no": una celda que ya era punto vuelve a quedar punto, sin efecto). Sin
  // seleccion, Ctrl borra toda la racha dibujada hacia ese lado sin cruzar
  // ni pisar un punto (drawingRunEdge); sin Ctrl borra una sola celda.
  const erase = (target, direction, wholeRun) => {
    const raw = value;
    let from, to;
    if (target.selectionStart !== target.selectionEnd) {
      from = target.selectionStart;
      to = target.selectionEnd;
    } else if (direction < 0) {
      to = target.selectionStart;
      from = wholeRun ? drawingRunEdge(raw, to, -1) : nextDrawingCell(raw, to - 1, -1);
    } else {
      from = target.selectionStart;
      to = wholeRun ? drawingRunEdge(raw, from, 1) : nextDrawingCell(raw, from, 1) + 1;
    }
    from = Math.max(0, from);
    to = Math.min(raw.length, to);
    const chars = raw.split('');
    for (let i = from; i < to; i++) if (chars[i] !== '\n') chars[i] = '.';
    onTextChange(block.id, chars.join(''));
    const caret = direction < 0 || target.selectionStart !== target.selectionEnd ? from : target.selectionStart;
    setTimeout(() => target.setSelectionRange?.(caret, caret), 0);
  };

  const onKeyDown = event => {
    // Backspace/Delete se interceptan SIEMPRE, incluso con Ctrl/Alt/Meta: el
    // borrado de palabra nativo del textarea borra caracteres reales y rompe
    // el ancho fijo de fila de la grilla (se comen puntitos en vez de
    // reemplazarlos por "."). Cualquier otra combinacion con modificador
    // (copiar, deshacer, etc.) sigue de largo hacia el comportamiento nativo.
    if (event.key === 'Backspace') { event.preventDefault(); erase(event.currentTarget, -1, event.ctrlKey || event.metaKey); return; }
    if (event.key === 'Delete') { event.preventDefault(); erase(event.currentTarget, 1, event.ctrlKey || event.metaKey); return; }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); return; }
    if (event.key.length === 1) { event.preventDefault(); write(event.currentTarget, event.key); }
  };

  return html`
    <div class="" data-drawing-rows=${block.drawingRows || 16} data-drawing-columns=${block.drawingColumns || 36}>
      <div class="">Escribí para reemplazar puntos · ← ↑ → ↓ para mover · Retroceso borra una celda · Ctrl+Retroceso borra lo dibujado hasta el punto</div>
      <textarea
        ref=${gridRef}
        class=""
        value=${value}
        spellcheck="false"
        aria-label="Pizarra de puntos"
        onFocus=${() => onFocusBlock?.(block.id)}
        onKeyDown=${onKeyDown}
        onPaste=${event => { event.preventDefault(); write(event.currentTarget, event.clipboardData?.getData('text') || ''); }}
        onInput=${event => { if (event.currentTarget.value !== value) onTextChange(block.id, event.currentTarget.value); }}
      />
    </div>
  `;
}

export function ScratchpadToggleBlock({
  block,
  handleTextInput,
  onTextChange,
  onToggleOpen,
  onChildrenTextChange,
  onKeyDown,
  onFocusBlock,
}) {
  return html`
    <div class="">
      <button type="button" class="" onClick=${() => onToggleOpen(block.id, block.open === false)}>${block.open === false ? '>' : 'v'}</button>
      <div class="">
        <${EditableWithGutter} block=${block} editableClass="sp-editable" handleTextInput=${handleTextInput} onTextChange=${onTextChange} onKeyDown=${onKeyDown} onFocusBlock=${onFocusBlock} placeholder="Toggle title" />
        ${block.open !== false && html`
          <textarea
            class=""
            placeholder="Hidden note"
            value=${block.childrenText || ''}
            onInput=${(e) => onChildrenTextChange(block.id, e.currentTarget.value)}
            onKeyDown=${(e) => multilineBlockKeyDown(e, block, onKeyDown)}
            onFocus=${() => onFocusBlock?.(block.id)}
          ></textarea>
        `}
      </div>
    </div>
  `;
}

export function ScratchpadCalloutBlock({ block, onTextChange, onKeyDown, onFocusBlock, onSlashQuery }) {
  return html`
    <div class="">
      <span class="">i</span>
      <${ScratchpadBulletListBlock} block=${block} variant="plain" placeholder="Callout"
        onTextChange=${onTextChange} onKeyDown=${onKeyDown} onFocusBlock=${onFocusBlock} onSlashQuery=${onSlashQuery} />
    </div>
  `;
}

const CODE_LANGS = ['text', 'html', 'python', 'javascript', 'bash', 'json', 'css'];
// sandbox SIN allow-same-origin: con las dos juntas el iframe puede tratarse
// a si mismo como origen unico y saltarse el resto de las restricciones --
// es la forma clasica de romper un sandbox de iframe. Sin allow-same-origin,
// el HTML corre con un origen opaco: puede ejecutar JS pero no leer/tocar
// nada de Aurora (cookies, storage, DOM del padre).
const HTML_PREVIEW_SANDBOX = 'allow-scripts';

function escapeScriptText(value) {
  return String(value || '').replace(/<\/script/gi, '<\\/script');
}

function previewDocument(lang, code) {
  if (lang === 'css') {
    return `<!doctype html><meta charset="utf-8"><style>${code || ''}</style><main><h2>Vista CSS</h2><p>Este texto usa los estilos del bloque.</p><button>Botón de ejemplo</button></main>`;
  }
  if (lang === 'javascript') {
    const safeCode = escapeScriptText(code);
    return `<!doctype html><meta charset="utf-8"><pre id="output">Ejecutando…</pre><script>
const out=document.getElementById('output'); const lines=[];
const write=(...v)=>{lines.push(v.map(x=>typeof x==='string'?x:JSON.stringify(x)).join(' '));out.textContent=lines.join('\\n')||'(sin output)'};
console.log=write; console.info=write; console.warn=write; console.error=write;
Promise.resolve().then(async()=>{${safeCode}}).then(()=>{if(!lines.length)out.textContent='(sin output)'}).catch(e=>{out.textContent='Error: '+(e&&e.stack||e)});
</script>`;
  }
  return String(code || '');
}

export function ScratchpadCodeBlock({ block, onTextChange, onPatchBlock, onOpenCanvas, onKeyDown, onFocusBlock, onNotebookAdvance, onNotebookRunCell, onNotebookRunFromHere, onNotebookStop, notebookBusy = false, notebookRunning = false, notebookStopping = false }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [outputExpanded, setOutputExpanded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const lang = block.lang || 'text';
  const execution = block.execution || null;
  const executionHistory = Array.isArray(block.executionHistory) ? block.executionHistory : [];
  const historyCount = executionHistory.length;
  const previewable = lang === 'html' || lang === 'css';
  const sandboxRunnable = lang === 'python' || lang === 'javascript' || lang === 'bash';
  const runnable = previewable || sandboxRunnable || lang === 'json';
  const running = !!notebookRunning;
  const normalizedTimeout = sandboxRunnable
    ? Math.max(1, Math.min(300, Math.round(Number(block.timeoutSec) || 30)))
    : null;
  const stale = !!execution && (
    Number(execution.sourceRevision || 0) !== Number(block.codeRevision || 0)
    || (!!execution.runtimeLang && String(execution.runtimeLang) !== String(lang))
    || (sandboxRunnable && execution.timeoutSec != null && Number(execution.timeoutSec) !== normalizedTimeout)
  );
  const runCount = Math.max(0, Number(execution?.count) || 0);
  const outputText = String(execution?.output || '(sin output)');
  const outputLong = outputText.length > 1600 || outputText.split('\n').length > 24;

  useEffect(() => setOutputExpanded(false), [execution?.ranAt]);

  const runCell = () => {
    if (previewable) { setPreviewOpen(true); return Promise.resolve(); }
    if (notebookBusy) return Promise.resolve();
    if ((sandboxRunnable || lang === 'json') && onNotebookRunCell) return onNotebookRunCell(block);
    return Promise.resolve();
  };

  const onRunClick = () => {
    if (previewable) { setPreviewOpen(open => !open); return; }
    void runCell();
  };

  const handleCodeKeyDown = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const canRunNow = previewable || !notebookBusy;
    if (e.key === 'Enter' && mod && !e.shiftKey && runnable && canRunNow) {
      e.preventDefault();
      void runCell();
      return;
    }
    if (e.key === 'Enter' && e.shiftKey && !mod && !e.altKey && runnable && canRunNow) {
      e.preventDefault();
      void runCell();
      onNotebookAdvance?.(block.id, lang);
      return;
    }
    multilineBlockKeyDown(e, block, onKeyDown);
  };

  const copyExecution = () => copiarTexto(outputText);
  const clearExecution = () => { setOutputExpanded(false); onPatchBlock(block.id, { execution: null }); };
  const executedAt = execution?.ranAt
    ? new Date(execution.ranAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '';

  return html`
    <div class="">
      <div class="">
        <span class="">In [${runCount || ' '}]:</span>
        <select
          class=""
          value=${lang}
          onChange=${(e) => { onPatchBlock(block.id, { lang: e.currentTarget.value, codeRevision: Date.now() }); setPreviewOpen(false); }}
        >
          ${CODE_LANGS.map(item => html`<option key=${item} value=${item}>${item}</option>`)}
        </select>
        ${sandboxRunnable && html`
          <select
            class="sp-code-timeout"
            value=${String(block.timeoutSec || 30)}
            aria-label="Timeout de ejecución"
            title="Tiempo máximo permitido para esta celda"
            onChange=${(e) => onPatchBlock(block.id, { timeoutSec: Number(e.currentTarget.value) || 30 })}
          >
            ${[5, 15, 30, 60, 120, 300].map(seconds => html`<option key=${seconds} value=${String(seconds)}>${seconds}s</option>`)}
          </select>
        `}
        ${onOpenCanvas && html`
          <button type="button" class="" onClick=${() => onOpenCanvas(block)} title="Abrir esta celda en Canvas">
            Canvas
          </button>
        `}
        ${runnable && html`
          ${running && !previewable
            ? html`<button
                type="button"
                class="is-stop"
                disabled=${notebookStopping}
                onClick=${onNotebookStop}
                title="Detener esta ejecución"
              ><${Icon} name="stop" size=${11}/> ${notebookStopping ? 'Stopping…' : 'Stop'}</button>`
            : html`<button
                type="button"
                class=""
                disabled=${!previewable && notebookBusy}
                onClick=${onRunClick}
                title="Ctrl/Cmd+Enter: ejecutar · Shift+Enter: ejecutar y avanzar"
              >
                ${previewable
                  ? (previewOpen ? 'Cerrar preview' : html`<${Icon} name="play" size=${11}/> Preview`)
                  : html`<${Icon} name="play" size=${11}/> Run`}
              </button>`}
        `}
        ${(sandboxRunnable || lang === 'json') && onNotebookRunFromHere && html`
          <button
            type="button"
            class=""
            disabled=${notebookBusy}
            onClick=${() => onNotebookRunFromHere(block)}
            title="Ejecutar esta celda y todas las ejecutables que siguen"
          >Run from here</button>
        `}
        ${historyCount > 0 && html`
          <button
            type="button"
            class=""
            aria-expanded=${historyOpen}
            onClick=${() => setHistoryOpen(open => !open)}
            title="Ver las últimas ejecuciones de esta celda"
          >History · ${historyCount}</button>
        `}
      </div>
      <textarea
        class=""
        spellcheck=${false}
        aria-label=${`Código ${lang}`}
        aria-keyshortcuts="Control+Enter Meta+Enter Shift+Enter"
        value=${block.text || ''}
        onInput=${(e) => onTextChange(block.id, e.currentTarget.value, { codeRevision: Date.now() })}
        onKeyDown=${handleCodeKeyDown}
        onFocus=${() => onFocusBlock?.(block.id)}
      ></textarea>
      ${previewOpen && previewable && html`
        <iframe
          class=""
          sandbox=${HTML_PREVIEW_SANDBOX}
          srcdoc=${previewDocument(lang, block.text)}
          title=${`Preview ${lang}`}
        ></iframe>
      `}
      ${execution && html`
        <section class=${cx('sp-code-result', !execution.ok && !execution.cancelled && 'is-error', execution.cancelled && 'is-cancelled', stale && 'is-stale')}>
          <div class="">
            <span>Out [${runCount || ' '}]:</span>
            <span>${execution.cancelled ? '■ cancelado' : execution.timedOut ? '⌛ timeout' : execution.ok ? '✓' : '✗'}${execution.code != null ? ` exit ${execution.code}` : ''} · ${execution.runtimeLang || 'runtime desconocido'}${execution.timeoutSec != null ? ` · timeout ${execution.timeoutSec}s` : ''} · ${execution.durationMs || 0} ms${executedAt ? ` · ${executedAt}` : ''}${execution.truncated ? ' · truncado' : ''}</span>
            ${stale && html`<strong title="El código, runtime o timeout cambió desde esta ejecución">desactualizado</strong>`}
            ${outputLong && html`
              <button
                type="button"
                class=""
                aria-expanded=${outputExpanded}
                onClick=${() => setOutputExpanded(value => !value)}
                title=${outputExpanded ? 'Contraer salida' : 'Mostrar salida completa'}
              >${outputExpanded ? 'Contraer' : 'Ver todo'}</button>
            `}
            <button type="button" class="" onClick=${copyExecution} title="Copiar salida">Copiar</button>
            <button type="button" class="" onClick=${clearExecution} title="Limpiar último resultado">Limpiar</button>
          </div>
          <pre class=${cx('sp-code-output', outputLong && !outputExpanded && 'is-collapsed')}>${outputText}</pre>
        </section>
      `}
      ${historyOpen && historyCount > 0 && html`
        <section class="">
          <div class="">
            <strong>Execution history</strong>
            <span>${historyCount}/8</span>
            <button
              type="button"
              class=""
              onClick=${() => { setHistoryOpen(false); onPatchBlock(block.id, { executionHistory: [] }); }}
              title="Eliminar el historial de esta celda"
            >Clear history</button>
          </div>
          <div class="">
            ${[...executionHistory].reverse().map((item) => {
              const when = item.ranAt ? new Date(item.ranAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
              const state = item.cancelled ? '■ cancelado' : item.timedOut ? '⌛ timeout' : item.ok ? '✓ ok' : '✗ error';
              return html`
                <article class=${cx('sp-code-history-item', !item.ok && !item.cancelled && 'is-error')} key=${`${item.ranAt}-${item.count}`}>
                  <div class="">
                    <span>#${item.count || '?'}</span>
                    <strong>${state}</strong>
                    <span>${item.runtimeLang || 'runtime desconocido'}${item.timeoutSec != null ? ` · timeout ${item.timeoutSec}s` : ''} · ${item.durationMs || 0} ms${when ? ` · ${when}` : ''}${item.truncated ? ' · truncado' : ''}</span>
                  </div>
                  <pre>${String(item.output || '(sin output)')}</pre>
                </article>
              `;
            })}
          </div>
        </section>
      `}
    </div>
  `;
}

export function ScratchpadImageBlock({ block, onPatchBlock }) {
  const setUrl = (url) => onPatchBlock(block.id, { url });
  const setCaption = (caption) => onPatchBlock(block.id, { caption, text: caption });
  const setAlt = (alt) => onPatchBlock(block.id, { alt });
  const setTextOrFile = (text, file) => {
    if (file) {
      readFile(file);
      return;
    }
    const value = String(text || '').trim();
    if (/^(https?:\/\/|data:image\/)/i.test(value)) setUrl(value);
  };
  const readFile = (file) => {
    if (!file || !file.type?.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => setUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
  };
  const handlePaste = (event) => {
    const image = [...(event.clipboardData?.files || [])].find(file => file.type?.startsWith('image/'));
    const text = event.clipboardData?.getData('text/plain') || '';
    if (!image && !text.trim()) return;
    event.preventDefault();
    setTextOrFile(text, image);
  };
  const handleDrop = (event) => {
    event.preventDefault();
    const image = [...(event.dataTransfer?.files || [])].find(file => file.type?.startsWith('image/'));
    const text = event.dataTransfer?.getData('text/plain') || '';
    setTextOrFile(text, image);
  };

  return html`
    <section
      class=""
      onPaste=${handlePaste}
      onDrop=${handleDrop}
      onDragOver=${(event) => event.preventDefault()}
      tabindex="0"
    >
      ${block.url
        ? html`<img
            src=${block.url}
            alt=${block.alt || block.caption || 'Scratchpad image'}
            class=""
            title="Clic para ampliar / editar"
            onClick=${() => Lightbox.open({
              src: block.url,
              alt: block.alt || block.caption,
              // Rotar/espejar exporta el canvas a dataURL -- con una imagen
              // remota (URL pegada a mano, sin CORS) el canvas queda
              // "tainted" y eso tira SecurityError. Solo editable si ya es
              // dataURL local.
              editable: /^data:/i.test(block.url),
              onSave: (dataUrl) => onPatchBlock(block.id, { url: dataUrl }),
            })}
          />`
        : html`
          <label class="">
            <input type="file" accept="image/*" onChange=${(e) => readFile(e.currentTarget.files?.[0])} />
            <strong>Add image</strong>
            <span>Upload, drop, or paste an image/URL.</span>
          </label>
        `}
      <div class="">
        ${!block.url?.startsWith('data:') && html`
          <input
            value=${block.url || ''}
            placeholder="Image URL"
            onInput=${(e) => setUrl(e.currentTarget.value)}
          />
        `}
        <input
          value=${block.caption || ''}
          placeholder="Caption"
          onInput=${(e) => setCaption(e.currentTarget.value)}
        />
        <input
          value=${block.alt || ''}
          placeholder="Alt text"
          onInput=${(e) => setAlt(e.currentTarget.value)}
        />
      </div>
    </section>
  `;
}

export function ScratchpadBookmarkBlock({ block, onPatchBlock }) {
  const patch = (next) => onPatchBlock(block.id, next);
  return html`
    <section class="">
      <div class="">link</div>
      <div class="">
        <input
          value=${block.title || ''}
          placeholder="Link title"
          onInput=${(e) => patch({ title: e.currentTarget.value, text: e.currentTarget.value })}
        />
        <input
          value=${block.url || ''}
          placeholder="https://example.com"
          onInput=${(e) => patch({ url: e.currentTarget.value })}
        />
        <textarea
          value=${block.description || ''}
          placeholder="Why this link matters"
          onInput=${(e) => patch({ description: e.currentTarget.value })}
        ></textarea>
      </div>
      ${block.url && html`<a class="" href=${block.url} target="_blank" rel="noreferrer">Open</a>`}
    </section>
  `;
}

// Task 15: campo de formulario. Varios apilados = un formulario dentro de la
// nota. `label` (cabecera del bloque) es la etiqueta; `text` guarda el valor.
const FORM_FIELD_KINDS = [
  ['text', 'Texto'], ['textarea', 'Párrafo'], ['number', 'Número'],
  ['date', 'Fecha'], ['check', 'Casilla'], ['select', 'Opciones'],
];

export function ScratchpadFormFieldBlock({ block, onTextChange, onPatchBlock, onFocusBlock }) {
  const kind = block.fieldType || 'text';
  const patch = (next) => onPatchBlock(block.id, next);
  const setValue = (v) => onTextChange(block.id, String(v));
  const options = Array.isArray(block.options) ? block.options : [];

  let control;
  if (kind === 'textarea') {
    control = html`<textarea class="" rows="2" value=${block.text || ''} placeholder="Respuesta"
      onFocus=${() => onFocusBlock(block.id)} onInput=${(e) => { autoSize(e.currentTarget); setValue(e.currentTarget.value); }}></textarea>`;
  } else if (kind === 'check') {
    control = html`<label class=""><input type="checkbox" checked=${block.text === 'true'}
      onChange=${(e) => setValue(e.currentTarget.checked)} /> ${block.text === 'true' ? 'Sí' : 'No'}</label>`;
  } else if (kind === 'select') {
    control = html`<select class="" value=${block.text || ''} onFocus=${() => onFocusBlock(block.id)} onChange=${(e) => setValue(e.currentTarget.value)}>
      <option value="">— elegí —</option>
      ${options.map(o => html`<option key=${o} value=${o}>${o}</option>`)}
    </select>`;
  } else {
    control = html`<input class="" type=${kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text'}
      value=${block.text || ''} placeholder="Respuesta" onFocus=${() => onFocusBlock(block.id)}
      onInput=${(e) => setValue(e.currentTarget.value)} />`;
  }

  return html`
    <section class="">
      <div class="">
        ${control}
        <select class="" title="Tipo de campo" value=${kind} onChange=${(e) => patch({ fieldType: e.currentTarget.value })}>
          ${FORM_FIELD_KINDS.map(([v, l]) => html`<option key=${v} value=${v}>${l}</option>`)}
        </select>
        <button type="button" class=${cx('sp-form-req', block.required && 'is-on')} title="Campo obligatorio"
          onClick=${() => patch({ required: !block.required })}>*</button>
      </div>
      ${kind === 'select' && html`<input class="" value=${options.join(', ')} placeholder="Opciones separadas por coma"
        onInput=${(e) => patch({ options: e.currentTarget.value.split(',').map(s => s.trim()).filter(Boolean) })} />`}
    </section>
  `;
}

// Vista Formulario: junta los bloques "Campo" de la nota en un formulario
// limpio para llenar (sin el chrome de edicion -- tipo/obligatorio/opciones,
// eso se sigue editando desde Bloques) y permite copiar las respuestas como
// JSON. Reutiliza el mismo control por tipo que ScratchpadFormFieldBlock,
// asi los dos lados (editar el campo / llenarlo) quedan consistentes.
function FormFieldControl({ block, onTextChange, onFocusBlock }) {
  const kind = block.fieldType || 'text';
  const setValue = (v) => onTextChange(block.id, String(v));
  const options = Array.isArray(block.options) ? block.options : [];
  if (kind === 'textarea') {
    return html`<textarea class="" rows="2" value=${block.text || ''} placeholder="Respuesta"
      onFocus=${() => onFocusBlock(block.id)} onInput=${(e) => { autoSize(e.currentTarget); setValue(e.currentTarget.value); }}></textarea>`;
  }
  if (kind === 'check') {
    return html`<label class=""><input type="checkbox" checked=${block.text === 'true'}
      onChange=${(e) => setValue(e.currentTarget.checked)} /> ${block.text === 'true' ? 'Sí' : 'No'}</label>`;
  }
  if (kind === 'select') {
    return html`<select class="" value=${block.text || ''} onFocus=${() => onFocusBlock(block.id)} onChange=${(e) => setValue(e.currentTarget.value)}>
      <option value="">— elegí —</option>
      ${options.map(o => html`<option key=${o} value=${o}>${o}</option>`)}
    </select>`;
  }
  return html`<input class="" type=${kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text'}
    value=${block.text || ''} placeholder="Respuesta" onFocus=${() => onFocusBlock(block.id)}
    onInput=${(e) => setValue(e.currentTarget.value)} />`;
}

export function ScratchpadFormView({ blocks = [], pageTitle, onTextChange, onFocusBlock }) {
  const [copied, setCopied] = useState(false);
  const fields = blocks.filter(b => b.type === 'form_field');

  const copyAnswers = async () => {
    const answers = {};
    fields.forEach((block, i) => { answers[block.label || `campo_${i + 1}`] = block.text || ''; });
    await copiarTexto(JSON.stringify({ nota: pageTitle || '', respuestas: answers }, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!fields.length) {
    return html`
      <div class="">
        <p>Esta nota no tiene campos de formulario todavía.</p>
        <p>Insertá un bloque <strong>Campo</strong> (menú Insertar, o escribí <code>/campo</code>) y apilá varios para armar el formulario.</p>
      </div>
    `;
  }

  return html`
    <div class="">
      <div class="">
        <strong>${pageTitle || 'Formulario'}</strong>
        <${Button} icon=${copied ? 'check' : 'copy'} onClick=${copyAnswers}>${copied ? 'Copiado' : 'Copiar respuestas'}<//>
      </div>
      ${fields.map((block, i) => html`
        <div class="" key=${block.id}>
          <label>${block.label || `Pregunta ${i + 1}`}${block.required && html`<span class=""> *</span>`}</label>
          <${FormFieldControl} block=${block} onTextChange=${onTextChange} onFocusBlock=${onFocusBlock} />
        </div>
      `)}
    </div>
  `;
}

export function ScratchpadCollectionTable({ block, onRows }) {
  const columns = block.columns || ['Name'];
  const rows = block.rows || [];
  const updateCell = (rowId, cellIndex, value) => {
    onRows(block.id, rows.map(row => row.id === rowId
      ? { ...row, cells: columns.map((_, i) => i === cellIndex ? value : (row.cells?.[i] || '')) }
      : row));
  };
  const addRow = () => {
    onRows(block.id, [...rows, { id: `row_${Date.now()}`, cells: columns.map(() => '') }]);
  };
  const removeRow = (rowId) => {
    onRows(block.id, rows.filter(row => row.id !== rowId));
  };
  const renameColumn = (index, title) => {
    onRows(block.id, { columns: columns.map((c, i) => i === index ? title : c) });
  };
  const addColumn = () => {
    onRows(block.id, {
      columns: [...columns, 'New column'],
      rows: rows.map(row => ({ ...row, cells: [...(row.cells || []), ''] })),
    });
  };
  const removeColumn = (index) => {
    onRows(block.id, {
      columns: columns.filter((_, i) => i !== index),
      rows: rows.map(row => ({ ...row, cells: (row.cells || []).filter((_, i) => i !== index) })),
    });
  };
  return html`
    <section class="">
      <div class="">
        <strong>Notes table</strong>
        <div>
          <${Button} size="sm" onClick=${addColumn}>+ Column</${Button}>
          <${Button} size="sm" onClick=${addRow}>New row</${Button}>
        </div>
      </div>
      <div class="">
        <table>
          <thead>
            <tr>
              <th class="">#</th>
              ${columns.map((col, i) => html`
                <th>
                  <div class="">
                    <input value=${col} onInput=${(e) => renameColumn(i, e.currentTarget.value)} />
                    <button type="button" title="Delete column" onClick=${() => removeColumn(i)}>×</button>
                  </div>
                </th>
              `)}
              <th class=""></th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((row, rowIndex) => html`
              <tr key=${row.id}>
                <td class="">${rowIndex + 1}</td>
                ${columns.map((col, i) => html`
                  <td>
                    <input value=${row.cells?.[i] || ''} onInput=${(e) => updateCell(row.id, i, e.currentTarget.value)} />
                  </td>
                `)}
                <td class="">
                  <button type="button" title="Delete row" onClick=${() => removeRow(row.id)}>×</button>
                </td>
              </tr>
            `)}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

export function ScratchpadCollectionBoard({ block, onColumns }) {
  const columns = block.columns || [];
  const updateCard = (colId, cardId, text) => {
    onColumns(block.id, columns.map(col => col.id === colId
      ? { ...col, cards: col.cards.map(card => card.id === cardId ? { ...card, text } : card) }
      : col));
  };
  const addCard = (colId) => {
    onColumns(block.id, columns.map(col => col.id === colId
      ? { ...col, cards: [...col.cards, { id: `card_${Date.now()}`, text: '' }] }
      : col));
  };
  const removeCard = (colId, cardId) => {
    onColumns(block.id, columns.map(col => col.id === colId
      ? { ...col, cards: col.cards.filter(card => card.id !== cardId) }
      : col));
  };
  const moveCard = (fromId, cardId, dir) => {
    const fromIndex = columns.findIndex(col => col.id === fromId);
    const toIndex = fromIndex + dir;
    if (fromIndex < 0 || toIndex < 0 || toIndex >= columns.length) return;
    const card = columns[fromIndex].cards.find(item => item.id === cardId);
    if (!card) return;
    onColumns(block.id, columns.map((col, index) => {
      if (index === fromIndex) return { ...col, cards: col.cards.filter(item => item.id !== cardId) };
      if (index === toIndex) return { ...col, cards: [...col.cards, card] };
      return col;
    }));
  };
  const addColumn = () => {
    onColumns(block.id, [...columns, { id: `col_${Date.now()}`, title: 'New column', cards: [] }]);
  };
  const removeColumn = (colId) => {
    onColumns(block.id, columns.filter(col => col.id !== colId));
  };
  const renameColumn = (colId, title) => {
    onColumns(block.id, columns.map(col => col.id === colId ? { ...col, title } : col));
  };
  return html`
    <section class="sp-board-view">
      <div class="">
        <strong>Board</strong>
        <button type="button" title="Add column" onClick=${addColumn}><${Icon} name="plus" size=${13}/> Columna<//>
      </div>
      <div class="">
        ${columns.map((col, colIndex) => html`
          <div class="" key=${col.id}>
            <div class="">
              <input class="" value=${col.title} onInput=${(e) => renameColumn(col.id, e.currentTarget.value)} />
              <button type="button" class="" title="Add card" onClick=${() => addCard(col.id)}>+</button>
              <button type="button" title="Delete column" onClick=${() => removeColumn(col.id)}>×</button>
            </div>
            <div class="">
              ${col.cards.map(card => html`
                <div class="" key=${card.id}>
                  <textarea value=${card.text} placeholder="Card" onInput=${(e) => updateCard(col.id, card.id, e.currentTarget.value)}></textarea>
                  <div class="">
                    <button type="button" disabled=${colIndex === 0} onClick=${() => moveCard(col.id, card.id, -1)}>${'<'}</button>
                    <button type="button" disabled=${colIndex === columns.length - 1} onClick=${() => moveCard(col.id, card.id, 1)}>${'>'}</button>
                    <button type="button" title="Delete card" onClick=${() => removeCard(col.id, card.id)}>×</button>
                  </div>
                </div>
              `)}
            </div>
          </div>
        `)}
      </div>
    </section>
  `;
}

export function ScratchpadEmptyState({ onAddBlock }) {
  return html`
    <div class="">
      <div>
        <strong>Start writing</strong>
        <span>Capture a thought, paste research, or add a structured block.</span>
      </div>
      <${Button} variant="primary" onClick=${onAddBlock}>New block</${Button}>
    </div>
  `;
}

function fileManagerCrumbs(path) {
  const crumbs = [{ label: 'user', path: '.' }];
  if (!path || path === '.') return crumbs;
  let acc = '';
  for (const part of path.split('/').filter(Boolean)) {
    acc = acc ? `${acc}/${part}` : part;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

function formatFileSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac']);

function fileIconMeta(entry) {
  if (entry.type === 'dir') return { icon: 'folder', cls: 'sp-fm-icon-folder' };
  const ext = entry.name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'pdf') return { icon: 'file-text', cls: 'sp-fm-icon-pdf' };
  if (IMAGE_EXTS.has(ext)) return { icon: 'image', cls: 'sp-fm-icon-image' };
  if (AUDIO_EXTS.has(ext)) return { icon: 'music', cls: 'sp-fm-icon-audio' };
  return { icon: 'file-text', cls: 'sp-fm-icon-generic' };
}

// Gestor de archivos como vista PRINCIPAL (tercer surface, junto a Bloques y
// Vista lectura) -- navegacion por carpetas tipo explorador de archivos
// (Thunar), no el arbol chico de acceso rapido del sidebar (ese sigue
// aparte, sin tocar). Sin animaciones ni efectos: solo lista + breadcrumb.
export function ScratchpadFileManager({ root = '.', onOpenFile }) {
  const [path, setPath] = useState(root);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // {x, y, entry} -- entry null = clic derecho en area vacia (acciones de
  // carpeta), entry con datos = clic derecho sobre un archivo/carpeta.
  const [menu, setMenu] = useState(null);
  // window.prompt/confirm no muestran UI real dentro del iframe de la
  // extension (Chrome los auto-resuelve sin bloquear) -- por eso crear/
  // renombrar necesitan un input inline en vez de prompt().
  // {mode: 'newfolder'|'newfile'|'rename', entry, x, y, value}
  const [form, setForm] = useState(null);

  const refresh = () => {
    setLoading(true);
    setError('');
    return listarArchivos(path)
      .then(list => setEntries(list))
      .catch(e => setError(String(e?.message || e)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    listarArchivos(path)
      .then(list => { if (!cancelled) setEntries(list); })
      .catch(e => { if (!cancelled) setError(String(e?.message || e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [path]);

  // Cierra con cualquier click/scroll o Escape -- "si te salis de la zona no
  // cuenta" tambien aplica solo, porque el onContextMenu que abre el menu
  // esta pegado nada mas al contenedor de esta vista (ver mas abajo), asi
  // que clic derecho en cualquier otro lado de la app nunca llega aca.
  useEffect(() => {
    if (!menu) return;
    // mousedown pasa ANTES que click -- si cerramos aca sin filtrar, un
    // click real sobre un boton del menu (mousedown -> mouseup -> click)
    // borra el menu del DOM antes de que su propio onClick llegue a correr.
    const close = (e) => { if (e?.target?.closest('.sp-file-manager-menu')) return; setMenu(null); };
    const onKeyDown = (e) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('mousedown', close);
    document.addEventListener('scroll', close, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('scroll', close, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menu]);

  useEffect(() => {
    if (!form) return;
    const close = (e) => { if (e?.target?.closest('.sp-file-manager-form')) return; setForm(null); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [form]);

  function handleContextMenu(e) {
    e.preventDefault();
    const itemEl = e.target.closest('[data-fm-path]');
    const entry = itemEl ? entries.find(en => en.path === itemEl.dataset.fmPath) : null;
    setMenu({ x: e.clientX, y: e.clientY, entry });
  }

  function openForm(mode, entry) {
    const anchor = menu || { x: 0, y: 0 };
    setMenu(null);
    setForm({ mode, entry: entry || null, x: anchor.x, y: anchor.y, value: entry?.name || '' });
  }

  async function submitForm(e) {
    e.preventDefault();
    const value = form.value.trim();
    if (!value) { setForm(null); return; }
    if (form.mode === 'newfolder') {
      await crearDirArchivo(path === '.' ? value : `${path}/${value}`);
    } else if (form.mode === 'newfile') {
      await escribirArchivo(path === '.' ? value : `${path}/${value}`, '');
    } else if (form.mode === 'rename' && value !== form.entry.name) {
      await renombrarArchivo(form.entry.path, value);
    }
    setForm(null);
    refresh();
  }

  async function handleDelete(entry) {
    setMenu(null);
    await borrarArchivo(entry.path);
    refresh();
  }

  function handleOpenEntry(entry) {
    setMenu(null);
    if (entry.type === 'dir') setPath(entry.path);
    else onOpenFile?.(entry.path);
  }

  const dirs = entries.filter(e => e.type === 'dir');
  const files = entries.filter(e => e.type !== 'dir');
  const crumbs = fileManagerCrumbs(path);

  return html`
    <div class="" onContextMenu=${handleContextMenu}>
      <div class="">
        ${crumbs.map((c, i) => html`
          <span key=${c.path}>
            <button type="button" disabled=${i === crumbs.length - 1} onClick=${() => setPath(c.path)}>${c.label}</button>
            ${i < crumbs.length - 1 && html`<i>/</i>`}
          </span>
        `)}
      </div>
      ${loading && html`<p class="">Cargando...</p>`}
      ${error && html`<p class="">${error}</p>`}
      ${!loading && !error && !entries.length && html`<p class="">Carpeta vacía.</p>`}
      ${!loading && !error && html`
        <div class="">
          ${dirs.map(entry => html`
            <button type="button" key=${entry.path} data-fm-path=${entry.path} class="" onClick=${() => setPath(entry.path)}>
              <${Icon} name=${fileIconMeta(entry).icon} size=${16} class=${fileIconMeta(entry).cls} /><em>${entry.name}</em>
            </button>
          `)}
          ${files.map(entry => html`
            <button type="button" key=${entry.path} data-fm-path=${entry.path} class="" onClick=${() => onOpenFile?.(entry.path)}>
              <${Icon} name=${fileIconMeta(entry).icon} size=${16} class=${fileIconMeta(entry).cls} /><em>${entry.name}</em><small>${formatFileSize(entry.size)}</small>
            </button>
          `)}
        </div>
      `}
      ${menu && html`
        <div class="" style=${`top:${menu.y}px;left:${menu.x}px`} onClick=${(e) => e.stopPropagation()}>
          ${menu.entry
            ? html`
                <button type="button" onClick=${() => handleOpenEntry(menu.entry)}>${menu.entry.type === 'dir' ? 'Abrir carpeta' : 'Abrir archivo'}</button>
                <button type="button" onClick=${() => openForm('rename', menu.entry)}>Renombrar</button>
                <button type="button" onClick=${() => handleDelete(menu.entry)}>Eliminar</button>
              `
            : html`
                <button type="button" onClick=${() => openForm('newfolder')}>Nueva carpeta</button>
                <button type="button" onClick=${() => openForm('newfile')}>Nuevo archivo</button>
                <button type="button" onClick=${() => { setMenu(null); refresh(); }}>Actualizar</button>
              `}
        </div>
      `}
      ${form && html`
        <form class="" style=${`top:${form.y}px;left:${form.x}px`} onClick=${(e) => e.stopPropagation()} onMouseDown=${(e) => e.stopPropagation()} onSubmit=${submitForm}>
          <input
            type="text"
            autofocus
            value=${form.value}
            placeholder=${form.mode === 'newfolder' ? 'Nombre de la carpeta' : form.mode === 'newfile' ? 'nombre.md' : 'Nuevo nombre'}
            onInput=${(e) => setForm({ ...form, value: e.target.value })}
            onKeyDown=${(e) => { if (e.key === 'Escape') setForm(null); }}
          />
          <div class="">
            <button type="submit">${form.mode === 'rename' ? 'Renombrar' : 'Crear'}</button>
            <button type="button" onClick=${() => setForm(null)}>Cancelar</button>
          </div>
        </form>
      `}
    </div>
  `;
}

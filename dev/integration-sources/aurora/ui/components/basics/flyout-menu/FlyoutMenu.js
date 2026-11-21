const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;
import { Icon } from '/ui/components/basics/_shared/Icon.js';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.js';

// Navegador jerárquico (carpetas/archivos), no un menú de acciones -- para
// eso está DropdownMenu (ver conversación sobre la diferencia). Acá clickear
// un archivo dispara onSelectFile pero NO cierra el flyout entero: la idea
// es poder seguir navegando/eligiendo sin que se resetee cada vez. Solo
// click afuera o Escape cierran todo.
//
// Recursivo y data-driven: `items` es un árbol
// [{ type:'folder', name, children:[...] }, { type:'file', name, meta?, icon? }],
// no JSX autoreada nivel por nivel como DropdownMenuSub -- cada
// FlyoutFolderRow se resuelve solo contra sus propios `children`.
//
// Reusa FloatingPanel (misma idea de calcularPosicion() del flyout de
// música: medir el panel montado y voltear según espacio real) pero NO
// reusa DropdownMenu -- la semántica de click es distinta a propósito.
export function FlyoutMenu({ open, onOpenChange, items, onSelectFile, align = 'start', children }) {
  const [internal, setInternal] = useState(false);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : internal;
  const rootRef = useRef(null);

  function setOpen(next) {
    if (!controlled) setInternal(next);
    onOpenChange?.(next);
  }

  useEffect(() => {
    if (!isOpen) return undefined;
    function onDown(e) {
      if (rootRef.current?.contains(e.target)) return;
      if (e.target.closest?.('.au-flyout-content')) return;
      setOpen(false);
    }
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  return html`
    <div class="au-flyout-menu" ref=${rootRef} data-state=${isOpen ? 'open' : 'closed'}>
      <span class="au-flyout-trigger" onClick=${() => setOpen(!isOpen)} aria-expanded=${isOpen ? 'true' : 'false'}>${children}</span>
      ${isOpen && html`
        <${FloatingPanel} anchorEl=${rootRef.current} axis="vertical" align=${align} class="au-flyout-content" role="tree">
          <${FlyoutList} items=${items} onSelectFile=${onSelectFile} />
        <//>
      `}
    </div>
  `;
}

// El "cuál hermano está abierto" vive acá, no en cada fila -- sin esto,
// abrir Chrono Trigger no cierra a Castlevania: los dos quedan abiertos a
// la vez (y sus descendientes con ellos), amontonándose todos en pantalla.
// Sólo un hermano por lista puede estar abierto, igual que un navegador de
// carpetas real.
//
// notifyParentAlive: la fila padre que abrió esta lista (si la hay -- la
// lista raíz no tiene una). Se reenvía tal cual a cada fila hija para que
// puedan avisar "seguí vivo" hacia arriba (ver FlyoutFolderRow).
function FlyoutList({ items, onSelectFile, notifyParentAlive }) {
  const [openKey, setOpenKey] = useState(null);
  return html`
    <div class="au-flyout-list" role="group">
      ${(items && items.length > 0)
        ? items.map(item => {
          const key = item.id || item.name;
          return item.type === 'folder'
            ? html`<${FlyoutFolderRow} key=${key} folder=${item} onSelectFile=${onSelectFile} isOpen=${openKey === key} onOpen=${() => setOpenKey(key)} onClose=${() => setOpenKey(k => k === key ? null : k)} notifyAlive=${notifyParentAlive} />`
            : html`<${FlyoutFileRow} key=${key} file=${item} onSelectFile=${onSelectFile} />`;
        })
        : html`<div class="au-flyout-empty">(vacío)</div>`}
    </div>
  `;
}

function FlyoutFileRow({ file, onSelectFile }) {
  return html`
    <div class="au-flyout-row au-flyout-file" role="treeitem" title=${file.name} onClick=${() => onSelectFile?.(file)}>
      <${Icon} name=${file.icon || 'file'} size=${14} class="au-flyout-row-icon" />
      <span class="au-flyout-row-name">${file.name}</span>
      ${file.meta && html`<span class="au-flyout-row-meta">${file.meta}</span>`}
    </div>
  `;
}

function FlyoutFolderRow({ folder, onSelectFile, isOpen, onOpen, onClose, notifyAlive }) {
  const rowRef = useRef(null);
  const panelRef = useRef(null);
  const closeTimerRef = useRef(null);
  const hasChildren = (folder.children || []).length > 0;

  const clearTimer = () => { if (closeTimerRef.current) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null; } };
  // "Confirmo que sigo vivo": limpia mi propio timer Y avisa a mi ancestro
  // (si lo hay) que también debe seguir vivo -- así hovering el Nivel 4 de
  // una cadena mantiene abiertos 1, 2 y 3 sin que ninguno tenga que conocer
  // la geometría de los demás.
  const stayAlive = () => { clearTimer(); notifyAlive?.(); };
  const scheduleClose = () => { clearTimer(); closeTimerRef.current = setTimeout(onClose, 150); };
  useEffect(() => clearTimer, []);

  // Zona viva: mientras está abierto, un solo pointermove decide si el
  // cursor sigue sobre ESTA fila o SU PROPIO panel directo -- nunca un query
  // global de "cualquier panel abierto", que terminaba incluyendo paneles
  // de ramas hermanas sin relación (ej: clickear un archivo en la lista raíz
  // mantenía vivo un Nivel 1 completamente distinto, porque ambos comparten
  // el mismo panel raíz). Para que los niveles más profundos SÍ mantengan
  // vivos a sus ancestros, cada nivel propaga "sigo vivo" hacia arriba vía
  // notifyAlive en vez de que cada uno mire la geometría de todos los demás
  // -- misma idea de fondo que revisarPuntero() del flyout de música
  // (ui/modules/music/view/components/flyout-menu.js), pero expresada como
  // cadena de props en vez de un pool global de rects.
  useEffect(() => {
    if (!isOpen) return undefined;
    const dentro = (rect, x, y, margen = 10) => rect
      && x >= rect.left - margen && x <= rect.right + margen
      && y >= rect.top - margen && y <= rect.bottom + margen;
    function onPointerMove(e) {
      const rowRect = rowRef.current?.getBoundingClientRect();
      const panelRect = panelRef.current?.getBoundingClientRect();
      if (dentro(rowRect, e.clientX, e.clientY) || dentro(panelRect, e.clientX, e.clientY)) stayAlive();
      else scheduleClose();
    }
    document.addEventListener('pointermove', onPointerMove, true);
    return () => document.removeEventListener('pointermove', onPointerMove, true);
  }, [isOpen]);

  return html`
    <div class="au-flyout-row-wrap" ref=${rowRef}>
      <div
        class=${['au-flyout-row', 'au-flyout-folder', isOpen && 'is-open'].filter(Boolean).join(' ')}
        role="treeitem"
        title=${folder.name}
        aria-expanded=${hasChildren ? (isOpen ? 'true' : 'false') : undefined}
        onMouseEnter=${hasChildren ? () => { stayAlive(); onOpen(); } : undefined}
        onClick=${hasChildren ? () => (isOpen ? onClose() : onOpen()) : undefined}
      >
        <${Icon} name="folder" size=${14} class="au-flyout-row-icon" />
        <span class="au-flyout-row-name">${folder.name}</span>
        ${hasChildren && html`<${Icon} name="chevronRight" size=${14} class="au-flyout-row-arrow" />`}
      </div>
      ${isOpen && hasChildren && html`
        <${FloatingPanel} anchorEl=${rowRef.current} axis="horizontal" gap=${2} class="au-flyout-content" role="tree" panelRef=${panelRef}>
          <${FlyoutList} items=${folder.children} onSelectFile=${onSelectFile} notifyParentAlive=${stayAlive} />
        <//>
      `}
    </div>
  `;
}


import { Button } from '/ui/components/basics/button/Button.js';

const DEMO_ITEMS = [
  {
    type: 'folder', name: 'Castlevania', children: [
      { type: 'file', name: 'Simons Theme.mp3', meta: '3.1 MB' },
      { type: 'file', name: 'Bloodlines.mp3', meta: '2.8 MB' },
      {
        type: 'folder', name: 'Symphony of the Night', children: [
          { type: 'file', name: 'Dracula.mp3', meta: '4.0 MB' },
          { type: 'file', name: 'Requiem.mp3', meta: '3.6 MB' },
        ],
      },
    ],
  },
  {
    type: 'folder', name: 'Chrono Trigger', children: [
      { type: 'file', name: 'Corridors of Time.mp3', meta: '3.9 MB' },
    ],
  },
  { type: 'file', name: 'armor animaria.wav', meta: '812 KB' },
  { type: 'file', name: 'BLODDY TEARSS.mp3', meta: '2.2 MB' },
  // Cadena 1-1-1-1: 4 carpetas anidadas de a una, para estresar el flip
  // recursivo a varios niveles de profundidad.
  {
    type: 'folder', name: 'Nivel 1', children: [
      {
        type: 'folder', name: 'Nivel 2', children: [
          {
            type: 'folder', name: 'Nivel 3', children: [
              {
                type: 'folder', name: 'Nivel 4', children: [
                  { type: 'file', name: 'fondo.mp3', meta: '1.4 MB' },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];

export function Demo() {
  const [selected, setSelected] = useState('');

  return html`
    <div class="flex flex-col gap-3">
      <${FlyoutMenu} items=${DEMO_ITEMS} onSelectFile=${file => setSelected(file.name)}>
        <${Button} variant="outline">📂 Biblioteca<//>
      <//>
      ${selected && html`<div style="font-size:12.5px;color:var(--aurora-text-dim);">Seleccionado: <strong style="color:var(--aurora-accent);">${selected}</strong></div>`}
    </div>
  `;
}

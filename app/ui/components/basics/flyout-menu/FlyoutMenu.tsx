import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';
import './flyout-menu.css';

// Hierarchical navigator (folders/files), not an action menu -- for
// that there's DropdownMenu (see conversation about the difference). Here clicking
// a file fires onSelectFile but does NOT close the whole flyout: the idea
// is to keep navigating/choosing without resetting each time. Only
// outside click or Escape closes everything.
//
// Recursive and data-driven: `items` is a tree
// [{ type:'folder', name, children:[...] }, { type:'file', name, meta?, icon? }],
// not JSX hand-read level by level like DropdownMenuSub -- each
// FlyoutFolderRow resolves itself against its own `children`.
//
// Reuses FloatingPanel (same idea as calcularPosicion() from the music flyout:
// measure the mounted panel and flip based on real space) but does NOT
// reuse DropdownMenu -- the click semantics are intentionally different.
// fill: the menu is a whole view (Music's flyout): its root panel takes the
// width of its area instead of its longest row's.
export function FlyoutMenu({ open, onOpenChange, items, onSelectFile, align = 'start', fill = false, children }) {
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
      if (e.target.closest?.('.vesper-flyout-content')) return;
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

  return <div class={fill ? 'vesper-flyout-menu is-fill' : 'vesper-flyout-menu'} ref={rootRef} data-state={isOpen ? 'open' : 'closed'}>
      <span class="vesper-flyout-trigger" onClick={() => setOpen(!isOpen)} aria-expanded={isOpen ? 'true' : 'false'}>{children}</span>
      {isOpen && (
        <FloatingPanel anchorEl={rootRef.current} axis="vertical" align={align} matchWidth={fill} class="vesper-flyout-content" role="tree">
          <FlyoutList items={items} onSelectFile={onSelectFile} />
        </FloatingPanel>
      )}
    </div>
  ;
}

// "Which sibling is open" lives here, not in each row -- without this,
// opening Chrono Trigger doesn't close Castlevania: both stay open at
// the same time (and their descendants with them), piling up on screen.
// Only one sibling per list can be open, like a real folder navigator.
//
// notifyParentAlive: the parent row that opened this list (if there is one -- the
// root list doesn't have one). Passed as-is to each child row so they
// can say "I'm still alive" upward (see FlyoutFolderRow).
function FlyoutList({ items, onSelectFile, notifyParentAlive }) {
  const [openKey, setOpenKey] = useState(null);
  return <div class="vesper-flyout-list" role="group">
      {(items && items.length > 0)
        ? items.map(item => {
          const key = item.id || item.name;
          return item.type === 'folder'
            ? <FlyoutFolderRow key={key} folder={item} onSelectFile={onSelectFile} isOpen={openKey === key} siblingOpen={openKey !== null && openKey !== key} onOpen={() => setOpenKey(key)} onClose={() => setOpenKey(k => k === key ? null : k)} notifyAlive={notifyParentAlive} />
            : <FlyoutFileRow key={key} file={item} onSelectFile={onSelectFile}  />;
        })
        : <div class="vesper-flyout-empty">(empty)</div>}
    </div>
  ;
}

function FlyoutFileRow({ file, onSelectFile }) {
  return <div class="vesper-flyout-row vesper-flyout-file" role="treeitem" title={file.name} onClick={() => onSelectFile?.(file)}>
      <Icon name={file.icon || 'file'} size={14} class="vesper-flyout-row-icon"  />
      <span class="vesper-flyout-row-name">{file.name}</span>
      {file.meta && <span class="vesper-flyout-row-meta">{file.meta}</span>}
    </div>
  ;
}

// Hover intent: with a sibling already open, the pointer crossing this row
// on its way (diagonally) into that sibling's panel must not steal it. Open
// only once the pointer rests on the row this long (every move restarts the
// wait, so a slow crossing never opens it); with nothing open, open at once.
const REST_MS = 100;

function FlyoutFolderRow({ folder, onSelectFile, isOpen, siblingOpen, onOpen, onClose, notifyAlive }) {
  const rowRef = useRef(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const closeTimerRef = useRef(null);
  const openTimerRef = useRef(null);
  const hasChildren = (folder.children || []).length > 0;

  const clearTimer = () => { if (closeTimerRef.current) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null; } };
  const cancelOpen = () => { clearTimeout(openTimerRef.current); openTimerRef.current = null; };
  const onEnter = () => {
    stayAlive();
    if (!siblingOpen) return onOpen();
    cancelOpen();
    openTimerRef.current = setTimeout(onOpen, REST_MS);
  };
  const onMove = () => { if (openTimerRef.current) onEnter(); };
  useEffect(() => cancelOpen, []);
  // "I confirm I'm still alive": clears my own timer AND notifies my ancestor
  // (if it has one) that it must also stay alive -- so hovering Level 4 of
  // a chain keeps 1, 2, and 3 open without any of them needing to know
  // the geometry of the others.
  const stayAlive = () => { clearTimer(); notifyAlive?.(); };
  const scheduleClose = () => { clearTimer(); closeTimerRef.current = setTimeout(onClose, 150); };
  useEffect(() => clearTimer, []);

  // Live zone: while open, a single pointermove decides whether the
  // cursor is still on THIS row or ITS OWN direct panel -- never a global
  // query of "any open panel", which ended up including panels
  // from unrelated sibling branches (e.g. clicking a file in the root list
  // kept a completely different Level 1 alive, because both share
  // the same root panel). For deeper levels to keep
  // their ancestors alive, each level propagates "I'm alive" upward via
  // notifyAlive instead of each one checking the geometry of all others
  // -- same underlying idea as revisarPuntero() from the music flyout
  // (ui/modules/music/view/components/flyout-menu.js), but expressed as
  // a chain of props instead of a global pool of rects.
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

  return <div class="vesper-flyout-row-wrap" ref={rowRef}>
      <div
        ref={triggerRef}
        class={['vesper-flyout-row', 'vesper-flyout-folder', isOpen && 'is-open'].filter(Boolean).join(' ')}
        role="treeitem"
        title={folder.name}
        aria-expanded={hasChildren ? (isOpen ? 'true' : 'false') : undefined}
        onMouseEnter={hasChildren ? onEnter : undefined}
        onMouseMove={hasChildren ? onMove : undefined}
        onMouseLeave={hasChildren ? cancelOpen : undefined}
        onClick={hasChildren ? () => { cancelOpen(); isOpen ? onClose() : onOpen(); } : undefined}
      >
        <Icon name="folder" size={14} class="vesper-flyout-row-icon"  />
        <span class="vesper-flyout-row-name">{folder.name}</span>
        {hasChildren && <Icon name="chevronRight" size={14} class="vesper-flyout-row-arrow"  />}
      </div>
      {isOpen && hasChildren && <FloatingPanel anchorEl={triggerRef.current} axis="horizontal" gap={2} class="vesper-flyout-content" role="tree" panelRef={panelRef}>
          <FlyoutList items={folder.children} onSelectFile={onSelectFile} notifyParentAlive={stayAlive}  />
        </FloatingPanel>}
    </div>
  ;
}

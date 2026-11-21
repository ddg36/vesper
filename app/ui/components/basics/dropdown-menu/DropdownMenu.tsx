import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';
import './dropdown-menu.css';

function injectRecursive(node, mapFn) {
  if (node == null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(n => injectRecursive(n, mapFn));
  let current = mapFn(node) ?? node;
  if (current.props?.children != null) {
    const newChildren = injectRecursive(current.props.children, mapFn);
    if (newChildren !== current.props.children) current = cloneElement(current, { children: newChildren });
  }
  return current;
}

export function DropdownMenu({ open, onOpenChange, children }: { open?: boolean; onOpenChange?: (next: boolean) => void; children?: ComponentChildren }) {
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
    // portal=true takes the content out of here (goes to document.body), so
    // "outside" can't be just "not inside rootRef" -- a click on non-interactive
    // space of the ported panel (between items, over a
    // label) would be read as an outside click and close it abruptly.
    function onDown(e) {
      if (rootRef.current?.contains(e.target)) return;
      if (e.target.closest?.('.vesper-dropdown-menu-content')) return;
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

  const cloned = injectRecursive(children, child => {
    if (child?.type === DropdownMenuTrigger) return cloneElement(child, { onClick: () => setOpen(!isOpen), open: isOpen });
    if (child?.type === DropdownMenuContent) return cloneElement(child, { open: isOpen, closeMenu: () => setOpen(false), anchorEl: rootRef.current });
    return child;
  });

  return <div class="vesper-dropdown-menu" ref={rootRef} data-state={isOpen ? 'open' : 'closed'}>{cloned}</div>;
}

export function DropdownMenuTrigger({ onClick, open, className = '', children }: { onClick?: (event: MouseEvent) => void; open?: boolean; className?: string; children?: ComponentChildren }) {
  return <span class={['vesper-dropdown-menu-trigger', className].filter(Boolean).join(' ')} onClick={onClick} aria-expanded={open ? 'true' : 'false'}>{children}</span>;
}

// portal=true (default) takes the content out of its normal container and
// hangs it from document.body -- so it never clips against any edge: not an
// ancestor with overflow:auto/hidden (e.g. the Breadcrumb row, which
// scrolls horizontally and for that same reason clips any absolute child
// regardless of its z-index -- overflow-x:auto forces overflow-y to auto too,
// no way to ask "clip only in x"), not the viewport edge
// (FloatingPanel flips up/down based on real space, see
// conversation -- before this was opt-in and only Breadcrumb used it; the
// other ~50 uses could clip against the screen without anyone
// noticing until the trigger ended near an edge). portal={false}
// as an escape hatch if the old behavior is ever needed.
// anchorEl is injected by DropdownMenu (it's the .vesper-dropdown-menu node),
// position:fixed is calculated from its rect.
export function DropdownMenuContent({ open, closeMenu, align = 'start', className = '', children, portal = true, anchorEl }: { open?: boolean; closeMenu?: () => void; align?: string; className?: string; children?: ComponentChildren; portal?: boolean; anchorEl?: HTMLElement | null }) {
  if (!open) return null;
  const cloned = injectRecursive(children, child => {
    if (child?.type === DropdownMenuItem || child?.type === DropdownMenuCheckboxItem || child?.type === DropdownMenuRadioItem) {
      return cloneElement(child, {
        onClick: (e) => {
          if (child.props.disabled) return;
          if (child.type === DropdownMenuCheckboxItem) child.props.onCheckedChange?.(!child.props.checked);
          else child.props.onClick?.(e);
          closeMenu?.();
        },
      });
    }
    return child;
  });
  const cls = ['vesper-dropdown-menu-content', `vesper-dropdown-menu-align-${align}`, className].filter(Boolean).join(' ');

  if (portal && anchorEl) {
    return <FloatingPanel anchorEl={anchorEl} axis="vertical" align={align} class={cls} role="menu" forceBody={true}>{cloned}</FloatingPanel>;
  }

  return <div class={cls} role="menu">{cloned}</div>;
}

export function DropdownMenuLabel({ className = '', children }: { className?: string; children?: ComponentChildren }) {
  return <div class={['vesper-dropdown-menu-label', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function DropdownMenuSeparator() {
  return <div class="vesper-dropdown-menu-separator"></div>;
}

export function DropdownMenuShortcut({ children }: { children?: ComponentChildren }) {
  return <span class="vesper-dropdown-menu-shortcut">{children}</span>;
}

export function DropdownMenuItem({ onClick, disabled, danger, icon, className = '', children }: { onClick?: (event: MouseEvent) => void; disabled?: boolean; danger?: boolean; icon?: string; className?: string; children?: ComponentChildren }) {
  const cls = ['vesper-dropdown-menu-item', danger && 'is-danger', className].filter(Boolean).join(' ');
  return <div class={cls} role="menuitem" aria-disabled={disabled ? 'true' : undefined} onClick={disabled ? undefined : onClick}>
      {icon && <Icon name={icon} size={14} class="vesper-dropdown-menu-item-icon"  />}
      {children}
    </div>
  ;
}

export function DropdownMenuCheckboxItem({ checked, onCheckedChange, onClick, disabled, className = '', children }: { checked?: boolean; onCheckedChange?: (next: boolean) => void; onClick?: (event: MouseEvent) => void; disabled?: boolean; className?: string; children?: ComponentChildren }) {
  const cls = ['vesper-dropdown-menu-item', 'vesper-dropdown-menu-checkbox-item', className].filter(Boolean).join(' ');
  return <div class={cls} role="menuitemcheckbox" aria-checked={checked ? 'true' : 'false'} aria-disabled={disabled ? 'true' : undefined} onClick={disabled ? undefined : onClick}>
      <span class="vesper-dropdown-menu-item-check">{checked && <Icon name="check" size={13}  />}</span>
      {children}
    </div>
  ;
}

// One choice of several (the others are its siblings): a dot when chosen.
// `onClick` chooses it; the menu closes like after any item.
export function DropdownMenuRadioItem({ checked, onClick, disabled, className = '', children }: { checked?: boolean; onClick?: (event: MouseEvent) => void; disabled?: boolean; className?: string; children?: ComponentChildren }) {
  const cls = ['vesper-dropdown-menu-item', 'vesper-dropdown-menu-checkbox-item', className].filter(Boolean).join(' ');
  return <div class={cls} role="menuitemradio" aria-checked={checked ? 'true' : 'false'} aria-disabled={disabled ? 'true' : undefined} onClick={disabled ? undefined : onClick}>
      <span class="vesper-dropdown-menu-item-check">{checked && <span class="vesper-dropdown-menu-item-dot" />}</span>
      {children}
    </div>
  ;
}

// Submenu that unfolds to the side (like a folder opening its content)
// -- same idea as the cascading panels of the music flyout, but here
// without a chain: each Sub is independent and opens/closes on its own. The
// items that end inside (DropdownMenuItem/CheckboxItem, at any
// depth) are already wired by the injectRecursive of the
// DropdownMenuContent above -- clicking any of them closes the whole menu.
export function DropdownMenuSub({ children }: { children?: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const closeTimerRef = useRef(null);

  const cancelClose = () => {
    if (closeTimerRef.current) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null; }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => setOpen(false), 200);
  };
  useEffect(() => () => cancelClose(), []);

  const cloned = injectRecursive(children, child => {
    if (child?.type === DropdownMenuSubTrigger) {
      return cloneElement(child, {
        open,
        onMouseEnter: () => { cancelClose(); setOpen(true); },
        onMouseLeave: scheduleClose,
        onClick: () => setOpen(o => !o),
      });
    }
    if (child?.type === DropdownMenuSubContent) {
      return cloneElement(child, { open, anchorEl: rootRef.current, onMouseEnter: cancelClose, onMouseLeave: scheduleClose });
    }
    return child;
  });

  return <div class="vesper-dropdown-menu-sub" ref={rootRef}>{cloned}</div>;
}

export function DropdownMenuSubTrigger({ icon, disabled, className = '', children, open, onMouseEnter, onMouseLeave, onClick }: { icon?: string; disabled?: boolean; className?: string; children?: ComponentChildren; open?: boolean; onMouseEnter?: (event: MouseEvent) => void; onMouseLeave?: (event: MouseEvent) => void; onClick?: (event: MouseEvent) => void }) {
  const cls = ['vesper-dropdown-menu-item', 'vesper-dropdown-menu-sub-trigger', open && 'is-open', className].filter(Boolean).join(' ');
  return <div
      class={cls}
      role="menuitem"
      aria-haspopup="true"
      aria-expanded={open ? 'true' : 'false'}
      aria-disabled={disabled ? 'true' : undefined}
      onMouseEnter={disabled ? undefined : onMouseEnter}
      onMouseLeave={disabled ? undefined : onMouseLeave}
      onClick={disabled ? undefined : onClick}
    >
      {icon && <Icon name={icon} size={14} class="vesper-dropdown-menu-item-icon"  />}
      {children}
      <Icon name="chevronRight" size={14} class="vesper-dropdown-menu-sub-arrow"  />
    </div>
  ;
}

// Already pre-wired (see DropdownMenuSub comment) -- here it only
// positions and portals, with the same FloatingPanel but on the horizontal
// axis (opens to the right of the trigger, flips to the left if it doesn't fit).
export function DropdownMenuSubContent({ open, anchorEl, className = '', children, onMouseEnter, onMouseLeave }: { open?: boolean; anchorEl?: HTMLElement | null; className?: string; children?: ComponentChildren; onMouseEnter?: (event: MouseEvent) => void; onMouseLeave?: (event: MouseEvent) => void }) {
  if (!open || !anchorEl) return null;
  const cls = ['vesper-dropdown-menu-content', 'vesper-dropdown-menu-sub-content', className].filter(Boolean).join(' ');
  return <FloatingPanel anchorEl={anchorEl} axis="horizontal" gap={2} class={cls} role="menu" onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave} forceBody={true}>{children}</FloatingPanel>;
}

import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import './context-menu.css';
import { DropdownMenuItem as ContextMenuItem, DropdownMenuCheckboxItem as ContextMenuCheckboxItem } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';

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

// The items (Item/CheckboxItem/Separator/Label/Shortcut) are the SAME ones from
// DropdownMenu -- visually and functionally identical here, no need to
// reinvent them. Only the trigger (right-click instead of click, and
// positioned at the cursor instead of below the trigger) is different.
export function ContextMenu({ children }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    function onDown(e) { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); }
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const cloned = injectRecursive(children, child => {
    if (child?.type === ContextMenuTrigger) {
      return cloneElement(child, {
        onContextMenu: (e) => {
          e.preventDefault();
          setPos({ x: e.clientX, y: e.clientY });
          setOpen(true);
        },
      });
    }
    if (child?.type === ContextMenuContent) return cloneElement(child, { open, pos, closeMenu: () => setOpen(false) });
    return child;
  });

  return <div class="vesper-context-menu" ref={rootRef}>{cloned}</div>;
}

export function ContextMenuTrigger({ onContextMenu, className = '', children }) {
  return <div class={['vesper-context-menu-trigger', className].filter(Boolean).join(' ')} onContextMenu={onContextMenu}>{children}</div>;
}

export function ContextMenuContent({ open, pos, closeMenu, className = '', children }) {
  if (!open) return null;
  const cloned = injectRecursive(children, child => {
    if (child?.type === ContextMenuItem || child?.type === ContextMenuCheckboxItem) {
      return cloneElement(child, {
        onClick: () => {
          if (child.props.disabled) return;
          if (child.type === ContextMenuCheckboxItem) child.props.onCheckedChange?.(!child.props.checked);
          else child.props.onClick?.();
          closeMenu?.();
        },
      });
    }
    return child;
  });
  return <div class={['vesper-dropdown-menu-content', 'vesper-context-menu-content', className].filter(Boolean).join(' ')} style={{ left: `${pos.x}px`, top: `${pos.y}px` }} role="menu">
      {cloned}
    </div>
  ;
}

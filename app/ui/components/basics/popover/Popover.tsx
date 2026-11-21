import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';
import './popover.css';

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

export function Popover({ open, defaultOpen = false, onOpenChange, className = '', children }: { open?: boolean; defaultOpen?: boolean; onOpenChange?: (next: boolean) => void; className?: string; children?: ComponentChildren }) {
  const [internal, setInternal] = useState(defaultOpen);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : internal;
  const rootRef = useRef(null);

  function setOpen(next) {
    if (!controlled) setInternal(next);
    onOpenChange?.(next);
  }

  useEffect(() => {
    if (!isOpen) return undefined;
    // portal=true (default) saca el contenido a document.body -- "afuera"
    // no puede ser sólo "no está dentro de rootRef" (ver mismo fix en
    // DropdownMenu), o un click adentro del panel portado se leería como
    // click afuera y cerraría de golpe.
    function onDocPointerDown(e) {
      if (rootRef.current?.contains(e.target)) return;
      if (e.target.closest?.('.vesper-popover-content')) return;
      setOpen(false);
    }
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDocPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  const cloned = injectRecursive(children, child => {
    if (child?.type === PopoverTrigger) return cloneElement(child, { onClick: () => setOpen(!isOpen), open: isOpen });
    if (child?.type === PopoverContent) return cloneElement(child, { open: isOpen, anchorEl: rootRef.current });
    return child;
  });

  return <div class={['vesper-popover', className].filter(Boolean).join(' ')} ref={rootRef} data-state={isOpen ? 'open' : 'closed'}>{cloned}</div>;
}

export function PopoverTrigger({ onClick, open, className = '', children }: { onClick?: (event: MouseEvent) => void; open?: boolean; className?: string; children?: ComponentChildren }) {
  return <span class={['vesper-popover-trigger', className].filter(Boolean).join(' ')} onClick={onClick} aria-expanded={open ? 'true' : 'false'}>{children}</span>;
}

// portal=true (default) usa FloatingPanel para posicionarse fuera de
// cualquier ancestro con overflow:auto/hidden y voltear arriba/abajo según
// espacio real -- mismo motor que DropdownMenuContent, ver ese archivo.
// portal={false} vuelve al CSS estático viejo (position:absolute + align).
export function PopoverContent({ open, align = 'start', className = '', children, portal = true, anchorEl }: { open?: boolean; align?: string; className?: string; children?: ComponentChildren; portal?: boolean; anchorEl?: HTMLElement | null }) {
  if (!open) return null;
  const cls = ['vesper-popover-content', `vesper-popover-align-${align}`, className].filter(Boolean).join(' ');

  if (portal && anchorEl) {
    return <FloatingPanel anchorEl={anchorEl} axis="vertical" align={align} class={cls} role="dialog">{children}</FloatingPanel>;
  }

  return <div class={cls} role="dialog">{children}</div>;
}

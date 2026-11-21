import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState, useRef } from 'preact/hooks';
import { useModalFocus } from '/ui/components/basics/_shared/useModalFocus.ts';
import { cloneElement } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './sheet.css';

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

export function Sheet({ open, defaultOpen = false, onOpenChange, children }) {
  const [internal, setInternal] = useState(defaultOpen);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : internal;

  function setOpen(next) {
    if (!controlled) setInternal(next);
    onOpenChange?.(next);
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type === SheetTrigger) return cloneElement(child, { onClick: () => setOpen(true) });
    if (child?.type === SheetContent) return cloneElement(child, { open: isOpen, onOpenChange: setOpen });
    return child;
  });

  return <div class="vesper-sheet-root">{cloned}</div>;
}

export function SheetTrigger({ onClick, className = '', children }) {
  return <span class={['vesper-sheet-trigger', className].filter(Boolean).join(' ')} onClick={onClick}>{children}</span>;
}

export function SheetContent({ open = false, onOpenChange, side = 'right', className = '', label, closeLabel = 'Close', children }: {
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  side?: 'left' | 'right' | 'top' | 'bottom';
  className?: string;
  label?: string;
  closeLabel?: string;
  children?: ComponentChildren;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useModalFocus(!!open, panel, () => onOpenChange?.(false));
  if (!open) return null;
  return <div class="vesper-sheet-overlay" onPointerDown={e => { if (e.target === e.currentTarget) onOpenChange?.(false); }}>
      <div ref={panel} tabIndex={-1} class={['vesper-sheet-content', `vesper-sheet-${side}`, className].filter(Boolean).join(' ')} role="dialog" aria-modal="true" aria-label={label}>
        <button type="button" class="vesper-sheet-close" onClick={() => onOpenChange?.(false)} aria-label={closeLabel}>
          <Icon name="close" size={15}  />
        </button>
        {children}
      </div>
    </div>
  ;
}

export function SheetHeader({ children }) { return <div class="vesper-sheet-header">{children}</div>; }

export function SheetTitle({ children }) { return <h3 class="vesper-sheet-title">{children}</h3>; }

export function SheetDescription({ children }) { return <p class="vesper-sheet-description">{children}</p>; }

export function SheetFooter({ children }) { return <div class="vesper-sheet-footer">{children}</div>; }

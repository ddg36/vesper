import { h } from 'preact';
import { useState, useEffect } from 'preact/hooks';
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

  useEffect(() => {
    if (!isOpen) return undefined;
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen]);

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

export function SheetContent({ open, onOpenChange, side = 'right', className = '', children }) {
  if (!open) return null;
  return <div class="vesper-sheet-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onOpenChange?.(false); }}>
      <div class={['vesper-sheet-content', `vesper-sheet-${side}`, className].filter(Boolean).join(' ')} role="dialog" aria-modal="true">
        <button type="button" class="vesper-sheet-close" onClick={() => onOpenChange?.(false)} aria-label="Close">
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

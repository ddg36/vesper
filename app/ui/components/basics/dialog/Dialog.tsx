import { h } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Portal } from '/ui/components/basics/_shared/Portal.tsx';
import './dialog.css';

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

export function Dialog({ open, defaultOpen = false, onOpenChange, children }) {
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
    if (child?.type === DialogTrigger) return cloneElement(child, { onClick: () => setOpen(true) });
    if (child?.type === DialogContent) return cloneElement(child, { open: isOpen, onOpenChange: setOpen });
    return child;
  });

  return <>{cloned}</>;
}

export function DialogTrigger({ onClick, className = '', children }) {
  return <span class={['vesper-dialog-trigger', className].filter(Boolean).join(' ')} onClick={onClick}>{children}</span>;
}

export function DialogContent({ open, onOpenChange, className = '', children }) {
  if (!open) return null;
  return (
    <Portal>
      <div class="vesper-dialog-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onOpenChange?.(false); }}>
          <div class={['vesper-dialog-content', className].filter(Boolean).join(' ')} role="dialog" aria-modal="true">
            <button type="button" class="vesper-dialog-close" onClick={() => onOpenChange?.(false)} aria-label="Close">
              <Icon name="close" size={15}  />
            </button>
            {children}
          </div>
        </div>
    </Portal>
  );
}

export function DialogHeader({ children }) { return <div class="vesper-dialog-header">{children}</div>; }

export function DialogTitle({ children }) { return <h3 class="vesper-dialog-title">{children}</h3>; }

export function DialogDescription({ children }) { return <p class="vesper-dialog-description">{children}</p>; }

export function DialogFooter({ children }) { return <div class="vesper-dialog-footer">{children}</div>; }

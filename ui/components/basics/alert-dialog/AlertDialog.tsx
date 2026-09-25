import { h } from 'preact';
import { useEffect } from 'preact/hooks';
import './alert-dialog.css';

// Declarative (composed, shadcn-style) version of what ConfirmDialog.show()
// already resolves imperatively throughout vesper -- same aesthetics (blur,
// --vesper-border-strong, --vesper-shadow-lg), but as a component opened
// from the editor/a real view, controlled by props (no Context, same
// pattern as Accordion).
export function AlertDialog({ open, onOpenChange, children }) {
  useEffect(() => {
    if (!open) return undefined;
    function onKey(e) {
      if (e.key === 'Escape') onOpenChange?.(false);
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  if (!open) return null;
  return <div class="vesper-alert-dialog-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onOpenChange?.(false); }}>
      {children}
    </div>;
}

export function AlertDialogContent({ children }) {
  return <div class="vesper-alert-dialog-content" role="alertdialog" aria-modal="true">{children}</div>;
}

export function AlertDialogHeader({ children }) {
  return <div class="vesper-alert-dialog-header">{children}</div>;
}

export function AlertDialogTitle({ children }) {
  return <h3 class="vesper-alert-dialog-title">{children}</h3>;
}

export function AlertDialogDescription({ children }) {
  return <p class="vesper-alert-dialog-description">{children}</p>;
}

export function AlertDialogFooter({ children }) {
  return <div class="vesper-alert-dialog-footer">{children}</div>;
}

export function AlertDialogCancel({ onClick, children }) {
  return <button type="button" class="vesper-alert-dialog-btn vesper-alert-dialog-cancel" onClick={onClick}>{children}</button>;
}

export function AlertDialogAction({ onClick, danger = false, children }) {
  const cls = ['vesper-alert-dialog-btn', 'vesper-alert-dialog-action', danger ? 'is-danger' : ''].filter(Boolean).join(' ');
  return <button type="button" class={cls} onClick={onClick}>{children}</button>;
}

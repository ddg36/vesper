const { html } = globalThis;
const { useState, useEffect } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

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

  return html`<div class="au-sheet-root">${cloned}</div>`;
}

export function SheetTrigger({ onClick, className = '', children }) {
  return html`<span class=${['au-sheet-trigger', className].filter(Boolean).join(' ')} onClick=${onClick}>${children}</span>`;
}

export function SheetContent({ open, onOpenChange, side = 'right', className = '', children }) {
  if (!open) return null;
  return html`
    <div class="au-sheet-overlay" onMouseDown=${e => { if (e.target === e.currentTarget) onOpenChange?.(false); }}>
      <div class=${['au-sheet-content', `au-sheet-${side}`, className].filter(Boolean).join(' ')} role="dialog" aria-modal="true">
        <button type="button" class="au-sheet-close" onClick=${() => onOpenChange?.(false)} aria-label="Cerrar">
          <${Icon} name="close" size=${15} />
        </button>
        ${children}
      </div>
    </div>
  `;
}

export function SheetHeader({ children }) { return html`<div class="au-sheet-header">${children}</div>`; }
export function SheetTitle({ children }) { return html`<h3 class="au-sheet-title">${children}</h3>`; }
export function SheetDescription({ children }) { return html`<p class="au-sheet-description">${children}</p>`; }
export function SheetFooter({ children }) { return html`<div class="au-sheet-footer">${children}</div>`; }


import { Button } from '/ui/components/basics/button/Button.js';

export function Demo() {
  return html`
    <div class="au-sheet-demo-scene">
      <${Sheet}>
        <${SheetTrigger}>
          <${Button} variant="outline">Abrir panel<//>
        <//>
        <${SheetContent}>
          <${SheetHeader}>
            <${SheetTitle}>Configuración<//>
            <${SheetDescription}>Ajustá las preferencias del panel.<//>
          <//>
          <p style="margin:16px 0;font-size:12.5px;color:var(--aurora-text-dim);">Contenido del panel lateral acá.<//>
          <${SheetFooter}>
            <${Button} variant="primary">Guardar<//>
          <//>
        <//>
      <//>
    </div>
  `;
}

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

  return html`<div class="au-dialog-root">${cloned}</div>`;
}

export function DialogTrigger({ onClick, className = '', children }) {
  return html`<span class=${['au-dialog-trigger', className].filter(Boolean).join(' ')} onClick=${onClick}>${children}</span>`;
}

export function DialogContent({ open, onOpenChange, className = '', children }) {
  if (!open) return null;
  return html`
    <div class="au-dialog-overlay" onMouseDown=${e => { if (e.target === e.currentTarget) onOpenChange?.(false); }}>
      <div class=${['au-dialog-content', className].filter(Boolean).join(' ')} role="dialog" aria-modal="true">
        <button type="button" class="au-dialog-close" onClick=${() => onOpenChange?.(false)} aria-label="Cerrar">
          <${Icon} name="close" size=${15} />
        </button>
        ${children}
      </div>
    </div>
  `;
}

export function DialogHeader({ children }) { return html`<div class="au-dialog-header">${children}</div>`; }
export function DialogTitle({ children }) { return html`<h3 class="au-dialog-title">${children}</h3>`; }
export function DialogDescription({ children }) { return html`<p class="au-dialog-description">${children}</p>`; }
export function DialogFooter({ children }) { return html`<div class="au-dialog-footer">${children}</div>`; }


import { Button } from '/ui/components/basics/button/Button.js';
import { Label } from '/ui/components/basics/label/Label.js';
import { Input } from '/ui/components/basics/input/Input.js';

export function Demo() {
  return html`
    <div class="au-dialog-demo-scene">
      <div class="au-dialog-demo-deco"></div>
      <${Dialog}>
        <${DialogTrigger}>
          <${Button} variant="outline">Editar perfil<//>
        <//>
        <${DialogContent}>
          <${DialogHeader}>
            <${DialogTitle}>Editar perfil<//>
            <${DialogDescription}>Hacé cambios a tu perfil acá. Guardá cuando termines.<//>
          <//>
          <div class="flex flex-col gap-3" style="margin:12px 0;">
            <div class="flex flex-col gap-1">
              <${Label} htmlFor="au-dialog-demo-name">Nombre<//>
              <${Input} id="au-dialog-demo-name" defaultValue="Deml" />
            </div>
            <div class="flex flex-col gap-1">
              <${Label} htmlFor="au-dialog-demo-user">Usuario<//>
              <${Input} id="au-dialog-demo-user" defaultValue="@deml" />
            </div>
          </div>
          <${DialogFooter}>
            <${Button} variant="primary">Guardar cambios<//>
          <//>
        <//>
      <//>
    </div>
  `;
}

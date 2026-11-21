const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.js';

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

export function Popover({ open, defaultOpen = false, onOpenChange, className = '', children }) {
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
      if (e.target.closest?.('.au-popover-content')) return;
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

  return html`<div class=${['au-popover', className].filter(Boolean).join(' ')} ref=${rootRef} data-state=${isOpen ? 'open' : 'closed'}>${cloned}</div>`;
}

export function PopoverTrigger({ onClick, open, className = '', children }) {
  return html`<span class=${['au-popover-trigger', className].filter(Boolean).join(' ')} onClick=${onClick} aria-expanded=${open ? 'true' : 'false'}>${children}</span>`;
}

// portal=true (default) usa FloatingPanel para posicionarse fuera de
// cualquier ancestro con overflow:auto/hidden y voltear arriba/abajo según
// espacio real -- mismo motor que DropdownMenuContent, ver ese archivo.
// portal={false} vuelve al CSS estático viejo (position:absolute + align).
export function PopoverContent({ open, align = 'start', className = '', children, portal = true, anchorEl }) {
  if (!open) return null;
  const cls = ['au-popover-content', `au-popover-align-${align}`, className].filter(Boolean).join(' ');

  if (portal && anchorEl) {
    return html`<${FloatingPanel} anchorEl=${anchorEl} axis="vertical" align=${align} class=${cls} role="dialog">${children}<//>`;
  }

  return html`<div class=${cls} role="dialog">${children}</div>`;
}


import { Button } from '/ui/components/basics/button/Button.js';
import { Input } from '/ui/components/basics/input/Input.js';
import { Label } from '/ui/components/basics/label/Label.js';

export function Demo() {
  return html`
    <${Popover}>
      <${PopoverTrigger}>
        <${Button} variant="outline">Abrir popover<//>
      <//>
      <${PopoverContent}>
        <div class="flex flex-col gap-3" style="width:220px;">
          <div>
            <strong style="font-size:13px;color:var(--aurora-text);">Dimensiones<//>
            <p style="margin:2px 0 0;font-size:12px;color:var(--aurora-text-dim);">Ajustá el tamaño del panel.<//>
          </div>
          <div class="flex flex-col gap-2">
            <div class="flex items-center gap-2">
              <${Label} htmlFor="au-popover-demo-w" className="au-popover-demo-label">Ancho<//>
              <${Input} id="au-popover-demo-w" defaultValue="100%" className="au-popover-demo-input" />
            </div>
            <div class="flex items-center gap-2">
              <${Label} htmlFor="au-popover-demo-h" className="au-popover-demo-label">Alto<//>
              <${Input} id="au-popover-demo-h" defaultValue="25px" className="au-popover-demo-input" />
            </div>
          </div>
        </div>
      <//>
    <//>
  `;
}

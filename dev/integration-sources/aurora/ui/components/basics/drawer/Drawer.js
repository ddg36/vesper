const { html } = globalThis;
const { useState, useEffect, useRef } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;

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

export function Drawer({ open, defaultOpen = false, onOpenChange, children }) {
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
    if (child?.type === DrawerTrigger) return cloneElement(child, { onClick: () => setOpen(true) });
    if (child?.type === DrawerContent) return cloneElement(child, { open: isOpen, onOpenChange: setOpen });
    return child;
  });

  return html`<div class="au-drawer-root">${cloned}</div>`;
}

export function DrawerTrigger({ onClick, className = '', children }) {
  return html`<span class=${['au-drawer-trigger', className].filter(Boolean).join(' ')} onClick=${onClick}>${children}</span>`;
}

// Arrastrar el handle hacia abajo más de 80px cierra el drawer. Escucha en
// window (no en el handle) durante el gesto -- el mouse se mueve rápido y
// se sale del área chica del handle; depender de que el move llegue AL
// handle pierde eventos. Cubre mouse y touch reales (mobile).
export function DrawerContent({ open, onOpenChange, className = '', children }) {
  const [dragY, setDragY] = useState(0);
  const draggingRef = useRef(false);
  const startYRef = useRef(0);
  const dragYRef = useRef(0);

  if (!open) return null;

  function getY(e) {
    return e.touches ? e.touches[0].clientY : e.clientY;
  }

  function startDrag(e) {
    draggingRef.current = true;
    startYRef.current = getY(e);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd);
  }

  function onMove(e) {
    if (!draggingRef.current) return;
    if (e.touches) e.preventDefault();
    const delta = Math.max(0, getY(e) - startYRef.current);
    dragYRef.current = delta;
    setDragY(delta);
  }

  function onEnd() {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onEnd);
    window.removeEventListener('touchmove', onMove);
    window.removeEventListener('touchend', onEnd);
    if (dragYRef.current > 80) onOpenChange?.(false);
    dragYRef.current = 0;
    setDragY(0);
  }

  return html`
    <div class="au-drawer-overlay" onMouseDown=${e => { if (e.target === e.currentTarget) onOpenChange?.(false); }}>
      <div
        class=${['au-drawer-content', className].filter(Boolean).join(' ')}
        role="dialog"
        aria-modal="true"
        style=${dragY ? `transform:translateY(${dragY}px);transition:none;` : ''}
      >
        <div class="au-drawer-handle" onMouseDown=${startDrag} onTouchStart=${startDrag}></div>
        ${children}
      </div>
    </div>
  `;
}

export function DrawerHeader({ children }) { return html`<div class="au-drawer-header">${children}</div>`; }
export function DrawerTitle({ children }) { return html`<h3 class="au-drawer-title">${children}</h3>`; }
export function DrawerDescription({ children }) { return html`<p class="au-drawer-description">${children}</p>`; }
export function DrawerFooter({ children }) { return html`<div class="au-drawer-footer">${children}</div>`; }


import { Button } from '/ui/components/basics/button/Button.js';

export function Demo() {
  return html`
    <div class="au-drawer-demo-scene">
      <${Drawer}>
        <${DrawerTrigger}>
          <${Button} variant="outline">Abrir drawer<//>
        <//>
        <${DrawerContent}>
          <${DrawerHeader}>
            <${DrawerTitle}>Mover objetivo<//>
            <${DrawerDescription}>Arrastrá el handle hacia abajo para cerrar.<//>
          <//>
          <p style="margin:16px 0;font-size:12.5px;color:var(--aurora-text-dim);">Contenido del drawer acá.<//>
          <${DrawerFooter}>
            <${Button} variant="primary">Confirmar<//>
          <//>
        <//>
      <//>
    </div>
  `;
}

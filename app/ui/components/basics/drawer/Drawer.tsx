import { h } from 'preact';
import { useState, useRef, useLayoutEffect } from 'preact/hooks';
import { frameTask } from '../_shared/frameTask.ts';
import { useModalFocus } from '/ui/components/basics/_shared/useModalFocus.ts';
import { cloneElement } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './drawer.css';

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

  const cloned = injectRecursive(children, child => {
    if (child?.type === DrawerTrigger) return cloneElement(child, { onClick: () => setOpen(true) });
    if (child?.type === DrawerContent) return cloneElement(child, { open: isOpen, onOpenChange: setOpen });
    return child;
  });

  return <div class="vesper-drawer-root">{cloned}</div>;
}

export function DrawerTrigger({ onClick, className = '', children }) {
  return <span class={['vesper-drawer-trigger', className].filter(Boolean).join(' ')} onClick={onClick}>{children}</span>;
}

// Dragging the handle down more than 80px closes the drawer. Listens on
// window (not the handle) during the gesture -- the mouse moves fast and
// leaves the small handle area. Pointer events cover mouse, touch and pen.
export function DrawerContent({ open, onOpenChange, className = '', label, closeLabel = 'Close', children }) {
  const [dragY, setDragY] = useState(0);
  const stop = useRef(() => {});
  const change = useRef(onOpenChange);
  change.current = onOpenChange;
  const panel = useRef<HTMLDivElement>(null);
  useModalFocus(!!open, panel, () => onOpenChange?.(false));
  useLayoutEffect(() => {
    if (!open) { stop.current(); setDragY(0); }
    return () => stop.current();
  }, [open]);

  if (!open) return null;

  function startDrag(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    stop.current();
    setDragY(0);
    let delta = 0;
    const task = frameTask(() => setDragY(delta));
    const move = (event: PointerEvent) => {
      if (event.pointerId !== e.pointerId) return;
      delta = Math.max(0, event.clientY - e.clientY);
      task.schedule();
    };
    const cancel = () => { stop.current(); setDragY(0); };
    const end = (event: PointerEvent) => {
      if (event.pointerId !== e.pointerId) return;
      const close = event.type === 'pointerup' && Math.max(0, event.clientY - e.clientY) > 80;
      cancel();
      if (close) change.current?.(false);
    };
    stop.current = () => {
      task.cancel();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', cancel);
      stop.current = () => {};
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', cancel);
  }

  return <div class="vesper-drawer-overlay" onPointerDown={e => { if (e.target === e.currentTarget) onOpenChange?.(false); }}>
      <div
        ref={panel}
        tabIndex={-1}
        class={['vesper-drawer-content', className].filter(Boolean).join(' ')}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={dragY ? `transform:translateY(${dragY}px);transition:none;` : ''}
      >
        <button type="button" class="vesper-drawer-close" aria-label={closeLabel} onClick={() => onOpenChange?.(false)}>
          <Icon name="close" size={16} />
        </button>
        <div class="vesper-drawer-handle" onPointerDown={startDrag}></div>
        {children}
      </div>
    </div>
  ;
}

export function DrawerHeader({ children }) { return <div class="vesper-drawer-header">{children}</div>; }

export function DrawerTitle({ children }) { return <h3 class="vesper-drawer-title">{children}</h3>; }

export function DrawerDescription({ children }) { return <p class="vesper-drawer-description">{children}</p>; }

export function DrawerFooter({ children }) { return <div class="vesper-drawer-footer">{children}</div>; }

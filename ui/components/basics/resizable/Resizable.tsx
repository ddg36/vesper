import { h } from 'preact';
import { useState, useRef } from 'preact/hooks';
import { cloneElement } from 'preact';
import './resizable.css';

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

// A group of TWO panels split by a draggable handle. The ratio (0-1) is
// the first panel's share, applied as flex-basis. Uncontrolled by default
// (`defaultRatio`); pass `ratio` + `onRatioChange` to own it (to remember
// it). `min` / `max` bound it. The handle drags with a mouse, a finger or a
// pen (pointer events), and moves with the arrow keys (Home / End: the
// bounds) as a focusable `role="separator"`.
export function ResizablePanelGroup({ direction = 'horizontal', ratio, defaultRatio = 0.5, onRatioChange, min = 0.1, max = 0.9, className = '', children }: {
  direction?: 'horizontal' | 'vertical'; ratio?: number; defaultRatio?: number; onRatioChange?: (ratio: number) => void;
  min?: number; max?: number; className?: string; children?: any;
}) {
  const [internal, setInternal] = useState(defaultRatio);
  const current = ratio ?? internal;
  const groupRef = useRef(null);
  const change = (next: number) => {
    const bounded = Math.min(max, Math.max(min, next));
    if (ratio === undefined) setInternal(bounded);
    onRatioChange?.(bounded);
  };

  const cloned = injectRecursive(children, child => {
    if (child?.type === ResizablePanel) {
      const isFirst = child.props.slot !== 'last';
      return cloneElement(child, { size: isFirst ? current : 1 - current, direction });
    }
    if (child?.type === ResizableHandle) return cloneElement(child, { groupRef, onRatioChange: change, direction, ratio: current, min, max });
    return child;
  });

  const cls = ['vesper-resizable-group', direction === 'vertical' && 'vesper-resizable-group-vertical', className].filter(Boolean).join(' ');
  return <div class={cls} ref={groupRef}>{cloned}</div>;
}

export function ResizablePanel({ size = 0.5, direction, minSize = 0.1, className = '', children }: {
  size?: number; direction?: string; minSize?: number; className?: string; slot?: string; children?: any;
}) {
  const pct = Math.max(minSize, size) * 100;
  return <div class={['vesper-resizable-panel', className].filter(Boolean).join(' ')} style={{ flexBasis: `${pct}%` }}>{children}</div>;
}

const KEY_STEP = 0.02;

export function ResizableHandle({ groupRef, onRatioChange, direction = 'horizontal', ratio = 0.5, min = 0.1, max = 0.9, label = 'Resize' }: {
  groupRef?: any; onRatioChange?: (ratio: number) => void; direction?: string; ratio?: number; min?: number; max?: number; label?: string;
}) {
  const vertical = direction === 'vertical';
  function onPointerDown(e: PointerEvent) {
    e.preventDefault();
    const container = groupRef.current;
    if (!container) return;
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    let rafId = null;
    let pending = null;
    const flush = () => { rafId = null; if (pending !== null) onRatioChange(pending); };
    const onMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      pending = vertical ? (ev.clientY - rect.top) / rect.height : (ev.clientX - rect.left) / rect.width;
      if (rafId === null) rafId = requestAnimationFrame(flush);
    };
    const onUp = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (pending !== null) onRatioChange(pending);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      container.classList.remove('vesper-resizable-dragging');
    };
    container.classList.add('vesper-resizable-dragging');
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  }
  function onKeyDown(e: KeyboardEvent) {
    const back = vertical ? 'ArrowUp' : 'ArrowLeft';
    const forward = vertical ? 'ArrowDown' : 'ArrowRight';
    const next = e.key === back ? ratio - KEY_STEP : e.key === forward ? ratio + KEY_STEP : e.key === 'Home' ? min : e.key === 'End' ? max : null;
    if (next === null) return;
    e.preventDefault();
    onRatioChange(next);
  }

  return <div role="separator" tabIndex={0} aria-label={label} aria-orientation={vertical ? 'horizontal' : 'vertical'}
      aria-valuenow={Math.round(ratio * 100)} aria-valuemin={Math.round(min * 100)} aria-valuemax={Math.round(max * 100)}
      class={['vesper-resizable-handle', vertical && 'vesper-resizable-handle-vertical'].filter(Boolean).join(' ')}
      onPointerDown={onPointerDown} onKeyDown={onKeyDown}></div>;
}

import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { frameTask } from '../_shared/frameTask.ts';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, type Size, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { type Box, fitView, gridStep, HOME, LIMITS, type Limits, visibleArea, type View, zoomAround } from './board.ts';
import './board.css';

export * from './board.ts';

type SetView = (next: View | ((v: View) => View)) => void;

export interface BoardApi {
  ref: { current: HTMLDivElement | null };
  view: View;
  setView: SetView;
  grid: boolean;
  setGrid: (on: boolean) => void;
  limits: Limits;
  size: () => { w: number; h: number };
  zoom: (f: number) => void;
  fit: (box?: Box | null) => void;
  toWorld: (e: { clientX: number; clientY: number }) => { x: number; y: number };
  visible: () => Box;
}

/** A board's state. Pass `view` and `setView` to keep the view somewhere else (a drawing's own state). */
export function useBoard({ view: outer, setView: setOuter, grid: gridOn = true, min = LIMITS.min, max = LIMITS.max }: {
  view?: View; setView?: SetView; grid?: boolean; min?: number; max?: number;
} = {}): BoardApi {
  const ref = useRef<HTMLDivElement>(null);
  const [inner, setInner] = useState<View>(HOME);
  const [grid, setGrid] = useState(gridOn);
  const view = outer ?? inner;
  const setView: SetView = setOuter ?? setInner;
  const limits = { min, max };
  const rect = () => ref.current!.getBoundingClientRect();
  const size = () => { const r = rect(); return { w: r.width, h: r.height }; };
  return {
    ref, view, setView, grid, setGrid, limits, size,
    zoom: f => { const { w, h } = size(); setView(v => zoomAround(v, w / 2, h / 2, f, limits)); },
    fit: box => { const { w, h } = size(); setView(fitView(box ?? null, w, h, 80, limits)); },
    toWorld: e => { const r = rect(); return { x: (e.clientX - r.left - view.x) / view.z, y: (e.clientY - r.top - view.y) / view.z }; },
    visible: () => { const { w, h } = size(); return visibleArea(view, w, h); },
  };
}

/** The surface: a clipped paper with an optional grid that follows the view, and the wheel zooms around the
 *  pointer. Children draw themselves through `b.view` (`translate(x y) scale(z)`). `pan` moves the view with
 *  the middle button or Alt + drag (`'middle'`), with any drag (`'drag'`), or never (`false`). */
export function Board({ b, pan = 'middle', gridSize = 40, w = 'fill', h = 'fill', className = '', style, children, ...rest }: {
  b: BoardApi; pan?: 'middle' | 'drag' | false; gridSize?: number; w?: Size; h?: Size; className?: string; style?: Record<string, any>; children?: any; [key: string]: any;
}) {
  const latest = useRef(b);
  latest.current = b;
  type Motion = { kind: 'pan'; x: number; y: number } | { kind: 'zoom'; x: number; y: number; factor: number; limits: Limits };
  const pending = useRef<Motion[]>([]);
  const stopDrag = useRef(() => {});
  const task = useRef<ReturnType<typeof frameTask> | null>(null);
  if (!task.current) task.current = frameTask(() => {
    const motions = pending.current;
    pending.current = [];
    const el = latest.current.ref.current;
    if (!el || !motions.length) return;
    // All wheel events in this paint share one geometry read. Apply them in
    // order so moving the pointer or hitting a zoom limit loses no input.
    const rect = motions.some(m => m.kind === 'zoom') ? el.getBoundingClientRect() : null;
    latest.current.setView(view => motions.reduce((v, motion) => motion.kind === 'pan'
      ? { ...v, x: v.x + motion.x, y: v.y + motion.y }
      : zoomAround(v, motion.x - rect!.left, motion.y - rect!.top, motion.factor, motion.limits), view));
  });

  useEffect(() => {
    const el = b.ref.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY === 0) return;
      pending.current.push({ kind: 'zoom', x: e.clientX, y: e.clientY, factor: Math.exp(-e.deltaY * 0.0015), limits: latest.current.limits });
      task.current!.schedule();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      stopDrag.current();
      task.current!.cancel();
      pending.current = [];
    };
  }, []);

  const down = (e: PointerEvent) => {
    rest.onPointerDown?.(e);
    const wanted = pan === 'drag' ? e.button === 0 : pan === 'middle' && (e.button === 1 || (e.button === 0 && e.altKey));
    if (e.defaultPrevented || !wanted) return;
    e.preventDefault();
    stopDrag.current();
    let last = { x: e.clientX, y: e.clientY };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return;
      const dx = m.clientX - last.x, dy = m.clientY - last.y;
      last = { x: m.clientX, y: m.clientY };
      if (!dx && !dy) return;
      const previous = pending.current[pending.current.length - 1];
      if (previous?.kind === 'pan') { previous.x += dx; previous.y += dy; }
      else pending.current.push({ kind: 'pan', x: dx, y: dy });
      task.current!.schedule();
    };
    const finish = () => { stopDrag.current(); task.current!.flush(); };
    const up = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return;
      if (m.type === 'pointerup') move(m);
      finish();
    };
    stopDrag.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', finish);
      stopDrag.current = () => {};
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', finish);
  };

  const { view, grid } = b;
  const cell = gridStep(view.z, gridSize) * view.z;
  return (
    <Stack {...rest} gap={0} w={w} h={h} overflow="clip" contain elRef={b.ref} onPointerDown={down} className={['vesper-surface', grid && 'has-grid', className].filter(Boolean).join(' ')}
      style={{ backgroundSize: `${cell}px ${cell}px`, backgroundPosition: `${view.x}px ${view.y}px`, ...style }}>
      {children}
    </Stack>
  );
}

/** Zoom out, the zoom, zoom in, fit and the grid switch. `onFit` replaces the default (back to the origin). */
export function BoardControls({ b, size = 'sm', onFit, labels = {}, children }: {
  b: BoardApi; size?: 'xs' | 'sm'; onFit?: () => void; labels?: { zoomOut?: string; zoomIn?: string; fit?: string; grid?: string }; children?: any;
}) {
  return (
    <Row gap={1} align="center" className="vesper-surface-controls">
      <Button iconOnly size={size} variant="ghost" icon="zoomOut" title={labels.zoomOut ?? 'Zoom out'} onClick={() => b.zoom(1 / 1.2)} />
      <span class="vesper-surface-zoom">{Math.round(b.view.z * 100)}%</span>
      <Button iconOnly size={size} variant="ghost" icon="zoomIn" title={labels.zoomIn ?? 'Zoom in'} onClick={() => b.zoom(1.2)} />
      <Button iconOnly size={size} variant="ghost" icon="crosshair" title={labels.fit ?? 'Fit'} onClick={onFit ?? (() => b.fit(null))} />
      <Button iconOnly size={size} variant="ghost" icon="grid" title={labels.grid ?? 'Grid'} active={b.grid} onClick={() => b.setGrid(!b.grid)} />
      {children}
    </Row>
  );
}

import { h, createContext } from 'preact';
import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { accepts, nearest, type Box } from './reorder.ts';
import { frameTask } from '../_shared/frameTask.ts';
import './drag-drop.css';

// Drag and drop, two kinds:
//   DropZone  files from the computer: `area` is a box that also opens the
//             file picker; `overlay` wraps a whole view and covers it while
//             files are dragged over it.
//   Sortable  items put in order by dragging (mouse, touch, pen) or, with
//             the handle focused, the arrow keys. Works for a column, a row
//             or a grid: an item lands where the nearest item is.

const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

export function DropZone({ accept = '', multiple = true, onFiles, onReject, variant = 'area', icon = 'upload', label, hint, browseLabel, disabled = false, className = '', children }: {
  /** As an <input type=file>: `image/png,.json`; empty takes any file. */
  accept?: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  /** Files dropped that `accept` turned away. */
  onReject?: (files: File[]) => void;
  variant?: 'area' | 'overlay';
  icon?: string;
  label?: ComponentChildren;
  hint?: ComponentChildren;
  /** The area's button that opens the file picker; none without it. */
  browseLabel?: string;
  disabled?: boolean;
  className?: string;
  /** The area: more content under the label. The overlay: the view it covers. */
  children?: ComponentChildren;
}) {
  const [over, setOver] = useState(false);
  // dragenter / dragleave fire for every child crossed: count them.
  const depth = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const take = (list: FileList | null | undefined) => {
    const all = [...(list ?? [])];
    const kept = all.filter(f => accepts(accept, f)).slice(0, multiple ? undefined : 1);
    const turned = all.filter(f => !kept.includes(f));
    if (turned.length) onReject?.(turned);
    if (kept.length) onFiles(kept);
  };
  const events = disabled ? {} : {
    onDragEnter: (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setOver(true); },
    onDragOver: (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; },
    onDragLeave: (e: DragEvent) => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); },
    onDrop: (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false); take(e.dataTransfer?.files); },
  };
  const cls = ['vesper-dropzone', `is-${variant}`, over && 'is-over', disabled && 'is-disabled', className].filter(Boolean).join(' ');
  const picker = <input ref={input} type="file" accept={accept || undefined} multiple={multiple} hidden onChange={(e: any) => { take(e.currentTarget.files); e.currentTarget.value = ''; }} />;
  if (variant === 'overlay') {
    return (
      <div class={cls} {...events}>
        {children}
        {over && (
          <div class="vesper-dropzone-veil" aria-hidden="true">
            <Icon name={icon} size={28} />
            {label && <span class="vesper-dropzone-label">{label}</span>}
            {hint && <span class="vesper-dropzone-hint">{hint}</span>}
          </div>
        )}
      </div>
    );
  }
  return (
    <div class={cls} {...events}>
      <Icon name={icon} size={22} />
      {label && <span class="vesper-dropzone-label">{label}</span>}
      {hint && <span class="vesper-dropzone-hint">{hint}</span>}
      {browseLabel && <Button size="sm" variant="outline" disabled={disabled} onClick={() => input.current?.click()}>{browseLabel}</Button>}
      {children}
      {picker}
    </div>
  );
}

type Drag = { from: number; over: number; dx: number; dy: number };
type SortCtx = { drag: Drag | null; start: (index: number, e: PointerEvent, el: HTMLElement) => void; step: (index: number, by: number) => void };
const Ctx = createContext<SortCtx | null>(null);
/** Pixels the pointer moves before a press becomes a drag (a click stays a click). */
const SLOP = 4;

/** The items in the order the view shows them, each a SortableItem with its
 *  index; `onMove(from, to)` gets the move (reorder.ts `moved` applies it). */
export function Sortable({ onMove, label, className = '', children }: {
  onMove: (from: number, to: number) => void; label?: string; className?: string; children?: ComponentChildren;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const stop = useRef(() => {});
  const commit = useRef(onMove);
  commit.current = onMove;
  useEffect(() => () => stop.current(), []);
  const items = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-sortable-item]') ?? [])].filter(el => el.closest('[data-sortable]') === root.current);
  const start = (index: number, e: PointerEvent, el: HTMLElement) => {
    if (e.button !== 0) return;
    stop.current();
    setDrag(null);
    const boxes: Box[] = items().map(i => i.getBoundingClientRect());
    const self = boxes[index];
    if (!self) return;
    const x0 = e.clientX, y0 = e.clientY;
    let moving = false;
    let x = x0, y = y0;
    let current: Drag | null = null;
    const task = frameTask(() => {
      const dx = x - x0, dy = y - y0;
      const over = nearest(boxes, self.left + self.width / 2 + dx, self.top + self.height / 2 + dy);
      current = { from: index, over, dx, dy };
      setDrag(current);
    });
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return;
      const dx = m.clientX - x0, dy = m.clientY - y0;
      if (!moving && Math.hypot(dx, dy) < SLOP) return;
      if (!moving) { moving = true; el.setPointerCapture(e.pointerId); }
      x = m.clientX; y = m.clientY;
      task.schedule();
    };
    stop.current = () => {
      task.cancel();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      el.removeEventListener('lostpointercapture', abort);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', abort);
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      stop.current = () => {};
    };
    const abort = () => { stop.current(); setDrag(null); };
    const cancel = (u: PointerEvent) => { if (u.pointerId === e.pointerId) abort(); };
    const up = (u: PointerEvent) => {
      if (u.pointerId !== e.pointerId) return;
      if (moving) {
        if (u.clientX !== x || u.clientY !== y) move(u);
        task.flush();
      }
      stop.current();
      setDrag(null);
      if (current && current.over !== current.from) commit.current(current.from, current.over);
    };
    const escape = (k: KeyboardEvent) => { if (k.key === 'Escape') abort(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    el.addEventListener('lostpointercapture', abort);
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', abort);
  };
  const step = (index: number, by: number) => {
    const to = index + by;
    if (to >= 0 && to < items().length) onMove(index, to);
  };
  return (
    <Ctx.Provider value={{ drag, start, step }}>
      <div ref={root} data-sortable="" role="list" aria-label={label} class={['vesper-sortable', drag && 'is-sorting', className].filter(Boolean).join(' ')}>{children}</div>
    </Ctx.Provider>
  );
}

/** One item. `grab`: the whole item drags (a picture in a gallery); else
 *  only its SortableHandle does. Buttons and fields inside never start a drag. */
export function SortableItem({ index, grab = false, className = '', children }: {
  index: number; grab?: boolean; className?: string; children?: ComponentChildren;
}) {
  const ctx = useContext(Ctx);
  const dragging = ctx?.drag?.from === index;
  const target = ctx?.drag && ctx.drag.over === index && !dragging;
  const cls = ['vesper-sortable-item', dragging && 'is-dragging', target && 'is-target', grab && 'is-grab', className].filter(Boolean).join(' ');
  const onPointerDown = grab && ctx ? (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input, textarea, select, a, [contenteditable], [data-no-drag]')) return;
    ctx.start(index, e, e.currentTarget as HTMLElement);
  } : undefined;
  return (
    <div data-sortable-item="" role="listitem" class={cls} onPointerDown={onPointerDown}
      style={dragging ? { transform: `translate(${ctx!.drag!.dx}px, ${ctx!.drag!.dy}px)` } : undefined}>
      {children}
    </div>
  );
}

/** The grip that drags its item; focused, ↑ ↓ (or ← →) move it one place. */
export function SortableHandle({ index, label = 'Drag to reorder' }: { index: number; label?: string }) {
  const ctx = useContext(Ctx);
  const onKeyDown = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0;
    if (!by || !ctx) return;
    e.preventDefault();
    ctx.step(index, by);
  };
  return (
    <button type="button" class="vesper-sortable-handle" title={label} aria-label={label} onKeyDown={onKeyDown}
      onPointerDown={(e: PointerEvent) => ctx?.start(index, e, e.currentTarget as HTMLElement)}>
      <Icon name="grip" size={14} />
    </button>
  );
}

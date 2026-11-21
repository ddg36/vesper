import { h } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';
import './slider.css';
import './slider.gothic.css';

// value / defaultValue are always an array: one thumb, or two for a range.
// Pointer events with capture drag a thumb (a press on the track jumps the
// nearest one there); the mouse wheel over the slider moves a step per
// notch (Shift: ten); keys: arrows, PageUp / PageDown (ten), Home / End.
const WHEEL_PX_PER_STEP = 50;

const BUBBLE_MS = 700;

export function Slider({ value, defaultValue = [0], onValueChange, min = 0, max = 100, step = 1, disabled = false, format = String, label, className = '' }: {
  value?: number[]; defaultValue?: number[]; onValueChange?: (value: number[]) => void;
  min?: number; max?: number; step?: number; disabled?: boolean;
  /** How a value is shown in the bubble and read by screen readers. */
  format?: (value: number) => string; label?: string; className?: string;
}) {
  const [internal, setInternal] = useState(defaultValue);
  const controlled = value !== undefined;
  const values = controlled ? value : internal;
  const latest = useRef(values);
  latest.current = values;
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>();

  const decimals = (String(step).split('.')[1] ?? '').length;
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const snap = (v: number) => clamp(Number((Math.round((v - min) / step) * step + min).toFixed(decimals)));
  const pct = (v: number) => ((v - min) / (max - min)) * 100;

  function set(index: number, raw: number) {
    const next = [...latest.current];
    let v = snap(raw);
    if (index > 0) v = Math.max(v, next[index - 1]);
    if (index < next.length - 1) v = Math.min(v, next[index + 1]);
    if (v === next[index]) return;
    next[index] = v;
    latest.current = next;
    if (!controlled) setInternal(next);
    onValueChange?.(next);
  }

  function valueAt(clientX: number) {
    const rect = root.current!.getBoundingClientRect();
    return min + Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * (max - min);
  }

  /** The thumb that should answer at `v`; two thumbs on one value split
   *  by direction, so a range whose ends met can still open. */
  function nearest(v: number) {
    let best = 0;
    latest.current.forEach((x, i) => {
      const d = Math.abs(x - v), b = Math.abs(latest.current[best] - v);
      if (d < b || (d === b && v > x)) best = i;
    });
    return best;
  }

  function thumb(index: number) {
    return root.current?.querySelectorAll<HTMLElement>('.vesper-slider-thumb')[index];
  }

  function flash(index: number) {
    setShown(index);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setShown(s => (drag.current === null ? null : s)), BUBBLE_MS);
  }

  function onPointerDown(e: PointerEvent) {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    const own = (e.target as HTMLElement).closest<HTMLElement>('.vesper-slider-thumb');
    const v = valueAt(e.clientX);
    const index = own ? Number(own.dataset.index) : nearest(v);
    if (!own) set(index, v);
    drag.current = index;
    setShown(index);
    root.current!.setPointerCapture(e.pointerId);
    thumb(index)?.focus({ preventScroll: true });
  }

  function onPointerMove(e: PointerEvent) {
    if (drag.current !== null) set(drag.current, valueAt(e.clientX));
  }

  function onPointerUp() {
    if (drag.current === null) return;
    const index = drag.current;
    drag.current = null;
    flash(index);
  }

  // A wheel listener must not be passive to keep the page from scrolling;
  // Preact's onWheel cannot say so. It is added once and reads this
  // render's functions through `live`.
  const live = useRef({ set, nearest, valueAt, flash, disabled, step });
  live.current = { set, nearest, valueAt, flash, disabled, step };
  const wheelLeft = useRef(0);
  useEffect(() => {
    const el = root.current!;
    function onWheel(e: WheelEvent) {
      const { set, nearest, valueAt, flash, disabled, step } = live.current;
      if (disabled) return;
      e.preventDefault();
      const px = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? -e.deltaY : -e.deltaX) * (e.deltaMode === 1 ? 33 : 1);
      // A mouse notch is one step; a touchpad's small deltas add up.
      const notch = Math.abs(px) >= WHEEL_PX_PER_STEP || e.deltaMode === 1;
      wheelLeft.current = notch ? 0 : wheelLeft.current + px;
      const steps = notch ? Math.sign(px) : Math.trunc(wheelLeft.current / WHEEL_PX_PER_STEP);
      if (!steps) return;
      wheelLeft.current -= steps * WHEEL_PX_PER_STEP * (notch ? 0 : 1);
      const focused = [...el.querySelectorAll('.vesper-slider-thumb')].indexOf(document.activeElement as Element);
      const index = focused >= 0 ? focused : nearest(valueAt(e.clientX));
      set(index, latest.current[index] + steps * step * (e.shiftKey ? 10 : 1));
      flash(index);
    }
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  function onKeyDown(index: number, e: KeyboardEvent) {
    if (disabled) return;
    const v = latest.current[index];
    const to = {
      ArrowRight: v + step, ArrowUp: v + step, ArrowLeft: v - step, ArrowDown: v - step,
      PageUp: v + step * 10, PageDown: v - step * 10, Home: min, End: max,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    set(index, to);
    flash(index);
  }

  const isRange = values.length > 1;
  // The value shows while the thumb is dragged, wheeled, hovered or focused from the keyboard.
  const bubbleAt = shown ?? hovered ?? focused;
  return (
    <div ref={root} class={['vesper-slider', disabled && 'is-disabled', className].filter(Boolean).join(' ')}
      style={{ '--slider-start': `${isRange ? pct(values[0]) : 0}%`, '--slider-end': `${pct(values[values.length - 1])}%` }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      <div class="vesper-slider-track">
        <div class="vesper-slider-range" style={{ left: `${isRange ? pct(values[0]) : 0}%`, right: `${100 - pct(values[values.length - 1])}%` }} />
      </div>
      {values.map((v, i) => (
        <div
          key={i}
          data-index={i}
          class={['vesper-slider-thumb', shown === i && 'is-active'].filter(Boolean).join(' ')}
          style={{ left: `${pct(v)}%` }}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label={isRange ? `${label ?? ''} ${i === 0 ? 'min' : 'max'}`.trim() : label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={v}
          aria-valuetext={format(v)}
          aria-disabled={disabled ? 'true' : undefined}
          onKeyDown={e => onKeyDown(i, e)}
          onPointerEnter={() => setHovered(i)}
          onPointerLeave={() => setHovered(h => (h === i ? null : h))}
          onFocus={e => { if ((e.currentTarget as HTMLElement).matches(':focus-visible')) setFocused(i); }}
          onBlur={() => { setFocused(f => (f === i ? null : f)); setShown(s => (s === i && drag.current === null ? null : s)); }}
        />
      ))}
      {bubbleAt !== null && !disabled && thumb(bubbleAt) && (
        <FloatingPanel anchorEl={thumb(bubbleAt)} align="center" prefer="up" gap={8} class="vesper-slider-bubble" role="tooltip">{format(values[bubbleAt])}</FloatingPanel>
      )}
    </div>
  );
}

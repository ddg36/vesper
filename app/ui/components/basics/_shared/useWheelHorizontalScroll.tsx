import { useEffect } from 'preact/hooks';
import { horizontalWheelDelta } from './wheelHorizontal.ts';

// A scrollable horizontal strip owns the wheel while the pointer is over it,
// including at BOTH ends. Otherwise leftover deltas scroll an unrelated pane
// or the document. A strip that actually fits must not hijack page scrolling.
export function useWheelHorizontalScroll(ref, enabled = true) {
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return undefined;
    const onWheel = (e: WheelEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey) return; // preserve zoom
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 1) return;

      // Let nested text editors and independently scrolling panels handle
      // their own wheel. The nearest real scroll region owns the gesture.
      const target = e.target;
      if (target instanceof Element) {
        const nested = target.closest('textarea, select, [contenteditable="true"], [data-wheel-scroll-own]');
        if (nested && nested !== el && el.contains(nested)) return;
      }

      const delta = horizontalWheelDelta(e.deltaX, e.deltaY, e.deltaMode, el.clientHeight);
      if (delta === 0) return;
      e.preventDefault(); // also at scrollLeft = 0 or max
      e.stopPropagation(); // nested strips must not push an ancestor strip
      el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + delta));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref, enabled]);
}

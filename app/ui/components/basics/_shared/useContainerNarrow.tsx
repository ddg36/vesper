import { useEffect, useRef, useState } from 'preact/hooks';

/** Actual element width, not the viewport. Works in side-by-side browser
 * panes and nested Vesper workspaces. */
export function useContainerNarrow<T extends HTMLElement>(threshold: number) {
  const ref = useRef<T>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setNarrow(el.clientWidth < threshold);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [threshold]);
  return { ref, narrow };
}

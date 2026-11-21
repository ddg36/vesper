import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { FloatingPanel } from '../_shared/floatingPanel.tsx';
import './tooltip.css';
import '../_shared/floating.css';

type TooltipState = {
  open: boolean;
  id: string;
  anchor: { current: HTMLSpanElement | null };
  show: () => void;
  hide: () => void;
};
const TooltipContext = createContext<TooltipState | null>(null);

/** Each tooltip owns its anchor; wrappers and nested tooltips need no tree cloning. */
export function Tooltip({ delayDuration = 200, children }: { delayDuration?: number; children?: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const id = useId();
  useEffect(() => () => clearTimeout(timer.current), []);
  const state = useMemo<TooltipState>(() => ({
    open, id, anchor,
    show() {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setOpen(true), delayDuration);
    },
    hide() { clearTimeout(timer.current); setOpen(false); },
  }), [open, id, delayDuration]);
  return <TooltipContext.Provider value={state}>
    <span class="vesper-tooltip-root vesper-floating-anchor">{children}</span>
  </TooltipContext.Provider>;
}

export function TooltipTrigger({ onMouseEnter, onMouseLeave, onFocus, onBlur, open, className = '', children }: {
  onMouseEnter?: (event: MouseEvent) => void; onMouseLeave?: (event: MouseEvent) => void;
  onFocus?: (event: FocusEvent) => void; onBlur?: (event: FocusEvent) => void;
  open?: boolean; className?: string; children?: ComponentChildren;
}) {
  const state = useContext(TooltipContext);
  const visible = open ?? state?.open;
  return <span ref={state?.anchor} class={['vesper-tooltip-trigger', 'vesper-floating-anchor', className].filter(Boolean).join(' ')}
    onMouseEnter={event => { onMouseEnter?.(event); state?.show(); }}
    onMouseLeave={event => { onMouseLeave?.(event); state?.hide(); }}
    onFocus={event => { onFocus?.(event); state?.show(); }}
    onBlur={event => { onBlur?.(event); state?.hide(); }}
    onKeyDown={event => { if (event.key === 'Escape') state?.hide(); }}
    tabIndex={0} data-tooltip-anchor aria-describedby={visible ? state?.id : undefined}>
    {children}
  </span>;
}

export function TooltipContent({ open, side = 'top', anchorEl, className = '', children }: {
  open?: boolean; side?: string; anchorEl?: Element | null; className?: string; children?: ComponentChildren;
}) {
  const state = useContext(TooltipContext);
  if (!(open ?? state?.open)) return null;
  const anchor = anchorEl ?? state?.anchor.current;
  const cls = ['vesper-tooltip-content', `vesper-tooltip-${side}`, className].filter(Boolean).join(' ');
  if (anchor) return <FloatingPanel anchorEl={anchor} axis="vertical" align="center" prefer={side === 'top' ? 'up' : 'down'}
    class={`${cls} is-portaled`} role="tooltip" id={state?.id}>{children}</FloatingPanel>;
  return <span class={cls} role="tooltip" id={state?.id} data-floating="false">{children}</span>;
}

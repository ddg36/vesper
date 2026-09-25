import { h } from 'preact';
import { useLayoutEffect, useState, useRef } from 'preact/hooks';
import { keepInView } from '/ui/components/basics/_shared/keepInView.ts';
import { cloneElement } from 'preact';
import './tooltip.css';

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

export function Tooltip({ delayDuration = 200, children }) {
  const [open, setOpen] = useState(false);
  const timerRef = useRef(null);

  function show() {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setOpen(true), delayDuration);
  }
  function hide() {
    clearTimeout(timerRef.current);
    setOpen(false);
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type === TooltipTrigger) return cloneElement(child, { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide });
    if (child?.type === TooltipContent) return cloneElement(child, { open });
    return child;
  });

  return <span class="vesper-tooltip-root">{cloned}</span>;
}

export function TooltipTrigger({ onMouseEnter, onMouseLeave, onFocus, onBlur, className = '', children }) {
  return <span class={['vesper-tooltip-trigger', className].filter(Boolean).join(' ')} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave} onFocus={onFocus} onBlur={onBlur} tabIndex="0">
      {children}
    </span>;
}

export function TooltipContent({ open, side = 'top', className = '', children }) {
  const ref = useRef(null);
  useLayoutEffect(() => { if (open) keepInView(ref.current); }, [open]);
  if (!open) return null;
  return <span ref={ref} class={['vesper-tooltip-content', `vesper-tooltip-${side}`, className].filter(Boolean).join(' ')} role="tooltip">{children}</span>;
}

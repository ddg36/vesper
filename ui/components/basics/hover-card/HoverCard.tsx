import { h } from 'preact';
import { useState, useRef } from 'preact/hooks';
import { cloneElement } from 'preact';
import './hover-card.css';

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

export function HoverCard({ openDelay = 250, closeDelay = 150, children }) {
  const [open, setOpen] = useState(false);
  const timerRef = useRef(null);

  function show() {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setOpen(true), openDelay);
  }
  function hide() {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setOpen(false), closeDelay);
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type === HoverCardTrigger) return cloneElement(child, { onMouseEnter: show, onMouseLeave: hide });
    if (child?.type === HoverCardContent) return cloneElement(child, { open, onMouseEnter: show, onMouseLeave: hide });
    return child;
  });

  return <span class="vesper-hover-card-root">{cloned}</span>;
}

export function HoverCardTrigger({ onMouseEnter, onMouseLeave, className = '', children }) {
  return <span class={['vesper-hover-card-trigger', className].filter(Boolean).join(' ')} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>{children}</span>;
}

export function HoverCardContent({ open, onMouseEnter, onMouseLeave, className = '', children }) {
  if (!open) return null;
  return <div class={['vesper-hover-card-content', className].filter(Boolean).join(' ')} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>{children}</div>;
}

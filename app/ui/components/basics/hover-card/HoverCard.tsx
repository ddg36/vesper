import { h } from 'preact';
import { useEffect, useState, useRef } from 'preact/hooks';
import { cloneElement } from 'preact';
import './hover-card.css';
import '/ui/components/basics/_shared/floating.css';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';

function injectRecursive(node, mapFn) {
 if (node == null || typeof node!== 'object') return node;
 if (Array.isArray(node)) return node.map(n => injectRecursive(n, mapFn));
 let current = mapFn(node)?? node;
 if (current.props?.children!= null) {
 const newChildren = injectRecursive(current.props.children, mapFn);
 if (newChildren!== current.props.children) current = cloneElement(current, { children: newChildren });
 }
 return current;
}

export function HoverCard({ openDelay = 250, closeDelay = 150, children }) {
 const [open, setOpen] = useState(false);
 const timerRef = useRef(null);
 const anchorRef = useRef(null);
 useEffect(() => () => clearTimeout(timerRef.current), []);

 function show() {
 clearTimeout(timerRef.current);
 timerRef.current = setTimeout(() => setOpen(true), openDelay);
 }
 function hide() {
 clearTimeout(timerRef.current);
 timerRef.current = setTimeout(() => setOpen(false), closeDelay);
 }

 const cloned = injectRecursive(children, child => {
 if (child?.type === HoverCardTrigger) return cloneElement(child, { onMouseEnter: show, onMouseLeave: hide, anchorRef });
 if (child?.type === HoverCardContent) return cloneElement(child, { open, onMouseEnter: show, onMouseLeave: hide, anchorEl: anchorRef.current });
 return child;
 });

 return <span class="vesper-hover-card-root vesper-floating-anchor">{cloned}</span>;
}

export function HoverCardTrigger({ onMouseEnter, onMouseLeave, anchorRef, className = '', children }) {
 return <span ref={anchorRef} class={['vesper-hover-card-trigger', 'vesper-floating-anchor', className].filter(Boolean).join(' ')} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>{children}</span>;
}

export function HoverCardContent({ open, onMouseEnter, onMouseLeave, anchorEl, className = '', children }) {
 if (!open) return null;
 const cls = ['vesper-hover-card-content', className].filter(Boolean).join(' ');
 if (anchorEl) {
 return <FloatingPanel anchorEl={anchorEl} axis="vertical" align="start" class={cls} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>{children}</FloatingPanel>;
 }
 return <div class={cls} role="dialog" data-floating="false" onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>{children}</div>;
}

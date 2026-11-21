const { html } = globalThis;
const { useState, useRef } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;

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

  return html`<span class="au-hover-card-root">${cloned}</span>`;
}

export function HoverCardTrigger({ onMouseEnter, onMouseLeave, className = '', children }) {
  return html`<span class=${['au-hover-card-trigger', className].filter(Boolean).join(' ')} onMouseEnter=${onMouseEnter} onMouseLeave=${onMouseLeave}>${children}</span>`;
}

export function HoverCardContent({ open, onMouseEnter, onMouseLeave, className = '', children }) {
  if (!open) return null;
  return html`<div class=${['au-hover-card-content', className].filter(Boolean).join(' ')} onMouseEnter=${onMouseEnter} onMouseLeave=${onMouseLeave}>${children}</div>`;
}


import { Avatar, AvatarImage, AvatarFallback } from '/ui/components/basics/avatar/Avatar.js';

export function Demo() {
  return html`
    <div style="padding:30px 0;">
      <${HoverCard}>
        <${HoverCardTrigger}>
          <a href="#" onClick=${e => e.preventDefault()} style="color:var(--aurora-accent);font-size:13px;">@deml<//>
        <//>
        <${HoverCardContent}>
          <div class="flex gap-3">
            <${Avatar}>
              <${AvatarFallback}>DM<//>
            <//>
            <div class="flex flex-col gap-1">
              <strong style="font-size:13px;color:var(--aurora-text);">Deml<//>
              <p style="margin:0;font-size:12px;color:var(--aurora-text-dim);">Construyendo Aurora, un asistente local-first.<//>
            </div>
          </div>
        <//>
      <//>
    </div>
  `;
}

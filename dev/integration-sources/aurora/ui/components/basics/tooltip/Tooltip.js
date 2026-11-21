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

  return html`<span class="au-tooltip-root">${cloned}</span>`;
}

export function TooltipTrigger({ onMouseEnter, onMouseLeave, onFocus, onBlur, className = '', children }) {
  return html`
    <span class=${['au-tooltip-trigger', className].filter(Boolean).join(' ')} onMouseEnter=${onMouseEnter} onMouseLeave=${onMouseLeave} onFocus=${onFocus} onBlur=${onBlur} tabIndex="0">
      ${children}
    </span>
  `;
}

export function TooltipContent({ open, side = 'top', className = '', children }) {
  if (!open) return null;
  return html`<span class=${['au-tooltip-content', `au-tooltip-${side}`, className].filter(Boolean).join(' ')} role="tooltip">${children}</span>`;
}


import { Button } from '/ui/components/basics/button/Button.js';

export function Demo() {
  return html`
    <div class="flex items-center gap-6" style="padding:24px 0;">
      <${Tooltip}>
        <${TooltipTrigger}>
          <${Button} variant="outline">Pasá el mouse<//>
        <//>
        <${TooltipContent}>Agregar a favoritos<//>
      <//>

      <${Tooltip}>
        <${TooltipTrigger}>
          <${Button} variant="outline" size="sm">Abajo<//>
        <//>
        <${TooltipContent} side="bottom">Tooltip abajo<//>
      <//>
    </div>
  `;
}

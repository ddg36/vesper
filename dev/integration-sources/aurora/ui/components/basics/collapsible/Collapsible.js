const { html } = globalThis;
const { useState } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// Trigger/Content pueden venir anidados dentro de un <div> wrapper (ej: un
// header con título + trigger al lado) -- clonar solo hijos DIRECTOS los
// deja sin onClick. Sigue bajando SIEMPRE, incluso después de un match (un
// nodo que matchea puede tener OTRO target anidado adentro).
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

// Mismo patrón sin Context que Accordion -- clona Trigger/Content pasándoles
// el estado open. La animación de alto usa el truco CSS grid-template-rows
// 0fr/1fr (sin medir nada con JS/ResizeObserver -- evita esa clase entera
// de bugs, como el loop infinito que salió en Chart).
export function Collapsible({ open, defaultOpen = false, onOpenChange, disabled, className = '', children }) {
  const [internal, setInternal] = useState(defaultOpen);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : internal;

  function toggle() {
    if (disabled) return;
    const next = !isOpen;
    if (!controlled) setInternal(next);
    onOpenChange?.(next);
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type === CollapsibleTrigger) return cloneElement(child, { onClick: toggle, open: isOpen, disabled });
    if (child?.type === CollapsibleContent) return cloneElement(child, { open: isOpen });
    return child;
  });

  return html`
    <div class=${['au-collapsible', className].filter(Boolean).join(' ')} data-state=${isOpen ? 'open' : 'closed'}>
      ${cloned}
    </div>
  `;
}

export function CollapsibleTrigger({ onClick, open, disabled, className = '', children }) {
  return html`
    <button
      type="button"
      class=${['au-collapsible-trigger', className].filter(Boolean).join(' ')}
      onClick=${onClick}
      disabled=${disabled}
      aria-expanded=${open ? 'true' : 'false'}
    >
      ${children}
      <${Icon} name="chevronDown" size=${14} class="au-collapsible-chevron" />
    </button>
  `;
}

export function CollapsibleContent({ open, className = '', children }) {
  return html`
    <div class="au-collapsible-content-wrap" data-state=${open ? 'open' : 'closed'}>
      <div class=${['au-collapsible-content', className].filter(Boolean).join(' ')}>${children}</div>
    </div>
  `;
}


const REPOS = ['@aurora/ui-core', '@aurora/labs-studio', '@aurora/musica', '@aurora/voz-engine', '@aurora/scratchpad'];

export function Demo() {
  const [open, setOpen] = useState(false);

  return html`
    <div class="flex flex-col gap-6">
      <${Collapsible} open=${open} onOpenChange=${setOpen} className="au-collapsible-demo">
        <div class="au-collapsible-demo-header">
          <span>@deml tiene <strong>${REPOS.length}</strong> repos<//>
          <${CollapsibleTrigger}>${open ? 'Ocultar' : 'Ver todos'}<//>
        <//>
        <div class="au-collapsible-demo-item">${REPOS[0]}<//>
        <div class="au-collapsible-demo-item">${REPOS[1]}<//>
        <${CollapsibleContent}>
          <div class="flex flex-col gap-0">
            ${REPOS.slice(2).map(r => html`<div class="au-collapsible-demo-item" key=${r}>${r}<//>`)}
          </div>
        <//>
      <//>

      <${Collapsible} className="au-collapsible-demo au-collapsible-faq">
        <${CollapsibleTrigger}>¿Qué es Aurora?<//>
        <${CollapsibleContent}>
          <p class="au-collapsible-demo-text">Un asistente local-first hecho con Preact + htm, sin bundler, corriendo sobre un backend en Litestar.<//>
        <//>
      <//>
    </div>
  `;
}

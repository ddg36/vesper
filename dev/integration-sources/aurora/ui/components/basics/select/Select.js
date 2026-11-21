const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import { Icon } from '/ui/components/basics/_shared/Icon.js';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.js';

// Recorre TODO el árbol (wrappers DOM y componentes propios), y sigue
// bajando incluso después de un match -- SelectValue vive adentro de
// SelectTrigger, así que parar en el primer match (como en la v1 de este
// helper) lo deja sin su label. Un nodo que matchea puede tener OTRO
// target anidado adentro.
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

function collectLabels(node, map) {
  if (node == null || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach(n => collectLabels(n, map)); return; }
  if (node.type === SelectItem) { map[node.props.value] = node.props.children; return; }
  if (node.props?.children != null) collectLabels(node.props.children, map);
}

export function Select({ value, defaultValue, onValueChange, disabled, className = '', children }) {
  const [internal, setInternal] = useState(defaultValue ?? null);
  const [open, setOpen] = useState(false);
  const controlled = value !== undefined;
  const current = controlled ? value : internal;
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    // portal=true (default) saca el contenido a document.body -- ver mismo
    // fix en DropdownMenu/Popover.
    function onDocPointerDown(e) {
      if (rootRef.current?.contains(e.target)) return;
      if (e.target.closest?.('.au-select-content')) return;
      setOpen(false);
    }
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDocPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const labels = {};
  collectLabels(children, labels);

  function select(v) {
    if (!controlled) setInternal(v);
    onValueChange?.(v);
    setOpen(false);
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type === SelectTrigger) {
      return cloneElement(child, { onClick: () => !disabled && setOpen(o => !o), open, disabled });
    }
    if (child?.type === SelectValue) {
      return cloneElement(child, { label: current != null ? labels[current] : undefined });
    }
    if (child?.type === SelectContent) {
      return cloneElement(child, { open, onSelect: select, current, anchorEl: rootRef.current });
    }
    return child;
  });

  return html`
    <div class=${['au-select', className].filter(Boolean).join(' ')} ref=${rootRef} data-state=${open ? 'open' : 'closed'}>
      ${cloned}
    </div>
  `;
}

export function SelectTrigger({ onClick, open, disabled, className = '', children }) {
  return html`
    <button type="button" class=${['au-select-trigger', className].filter(Boolean).join(' ')} onClick=${onClick} disabled=${disabled} aria-expanded=${open ? 'true' : 'false'}>
      ${children}
      <${Icon} name="chevronDown" size=${14} class="au-select-trigger-icon" />
    </button>
  `;
}

export function SelectValue({ label, placeholder = 'Elegí una opción' }) {
  return html`<span class=${label != null ? 'au-select-value' : 'au-select-value is-placeholder'}>${label ?? placeholder}</span>`;
}

// portal=true (default) usa FloatingPanel -- mismo motor que
// DropdownMenuContent/PopoverContent, ver dropdown-menu/DropdownMenu.js.
export function SelectContent({ open, onSelect, current, className = '', children, portal = true, anchorEl }) {
  if (!open) return null;
  const cloned = injectRecursive(children, child => {
    if (child?.type !== SelectItem) return child;
    return cloneElement(child, { selected: child.props.value === current, onSelect: () => onSelect(child.props.value) });
  });
  const cls = ['au-select-content', className].filter(Boolean).join(' ');

  if (portal && anchorEl) {
    return html`<${FloatingPanel} anchorEl=${anchorEl} axis="vertical" matchWidth class=${cls} role="listbox">${cloned}<//>`;
  }

  return html`<div class=${cls} role="listbox">${cloned}</div>`;
}

export function SelectItem({ value, selected, onSelect, disabled, className = '', children }) {
  const cls = ['au-select-item', selected && 'is-selected', className].filter(Boolean).join(' ');
  return html`
    <div class=${cls} role="option" aria-selected=${selected ? 'true' : 'false'} onClick=${() => !disabled && onSelect?.()}>
      <span>${children}<//>
      ${selected && html`<${Icon} name="check" size=${13} class="au-select-item-check" />`}
    </div>
  `;
}


const FRUITS = [
  { value: 'apple', label: 'Manzana' },
  { value: 'banana', label: 'Banana' },
  { value: 'blueberry', label: 'Arándano' },
  { value: 'grapes', label: 'Uvas' },
  { value: 'pineapple', label: 'Ananá' },
];

export function Demo() {
  const [fruit, setFruit] = useState('blueberry');

  return html`
    <div class="flex flex-col gap-4" style="max-width:220px;">
      <${Select} value=${fruit} onValueChange=${setFruit}>
        <${SelectTrigger}>
          <${SelectValue} placeholder="Elegí una fruta" />
        <//>
        <${SelectContent}>
          ${FRUITS.map(f => html`<${SelectItem} key=${f.value} value=${f.value}>${f.label}<//>`)}
        <//>
      <//>
      <${Select} disabled>
        <${SelectTrigger}>
          <${SelectValue} placeholder="Deshabilitado" />
        <//>
      <//>
    </div>
  `;
}

const { html } = globalThis;
const { useState } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// Por si algún día un item viene envuelto (ej: con tooltip alrededor) --
// clonar solo hijos directos se rompe silenciosamente en ese caso.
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

export function ToggleGroup({ type = 'single', value, defaultValue, onValueChange, disabled, className = '', children }) {
  const [internal, setInternal] = useState(defaultValue ?? (type === 'multiple' ? [] : null));
  const controlled = value !== undefined;
  const current = controlled ? value : internal;

  function select(itemValue) {
    if (disabled) return;
    let next;
    if (type === 'multiple') {
      const list = Array.isArray(current) ? current : [];
      next = list.includes(itemValue) ? list.filter(v => v !== itemValue) : [...list, itemValue];
    } else {
      next = current === itemValue ? null : itemValue;
    }
    if (!controlled) setInternal(next);
    onValueChange?.(next);
  }

  function isActive(itemValue) {
    return type === 'multiple' ? (Array.isArray(current) && current.includes(itemValue)) : current === itemValue;
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type !== ToggleGroupItem) return child;
    return cloneElement(child, {
      pressed: isActive(child.props.value),
      onClick: () => select(child.props.value),
      disabled: disabled || child.props.disabled,
    });
  });

  return html`<div class=${['au-toggle-group', className].filter(Boolean).join(' ')} role="group">${cloned}</div>`;
}

export function ToggleGroupItem({ pressed, onClick, disabled, icon, title, className = '', children }) {
  const cls = ['au-toggle-group-item', pressed && 'is-pressed', className].filter(Boolean).join(' ');
  return html`
    <button type="button" class=${cls} onClick=${onClick} disabled=${disabled} title=${title} aria-pressed=${pressed ? 'true' : 'false'}>
      ${icon && html`<${Icon} name=${icon} size=${15} />`}
      ${children}
    </button>
  `;
}


export function Demo() {
  const [align, setAlign] = useState('left');
  const [marks, setMarks] = useState(['bold']);

  return html`
    <div class="flex flex-col gap-4">
      <${ToggleGroup} type="single" value=${align} onValueChange=${setAlign}>
        <${ToggleGroupItem} value="left" icon="chevronLeft" />
        <${ToggleGroupItem} value="center" icon="check" />
        <${ToggleGroupItem} value="right" icon="chevronRight" />
      <//>

      <${ToggleGroup} type="multiple" value=${marks} onValueChange=${setMarks}>
        <${ToggleGroupItem} value="bold">Negrita<//>
        <${ToggleGroupItem} value="italic">Cursiva<//>
        <${ToggleGroupItem} value="underline">Subrayado<//>
      <//>
    </div>
  `;
}

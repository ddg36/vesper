import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { cloneElement } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './toggle-group.css';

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

export type ToggleGroupValue = string | string[] | null;
export function ToggleGroup({ type = 'single', value, defaultValue, onValueChange, disabled, className = '', children }: { type?: 'single' | 'multiple'; value?: ToggleGroupValue; defaultValue?: ToggleGroupValue; onValueChange?: (value: ToggleGroupValue) => void; disabled?: boolean; className?: string; children?: ComponentChildren }) {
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

  return <div class={['vesper-toggle-group', className].filter(Boolean).join(' ')} role="group">{cloned}</div>;
}

export function ToggleGroupItem({ pressed, onClick, disabled, icon, title, className = '', children, "aria-label": ariaLabel }: { value?: string; pressed?: boolean; onClick?: (event: MouseEvent) => void; disabled?: boolean; icon?: string; title?: string; className?: string; children?: ComponentChildren; "aria-label"?: string }) {
  const cls = ['vesper-toggle-group-item', pressed && 'is-pressed', className].filter(Boolean).join(' ');
  return <button type="button" class={cls} onClick={onClick} disabled={disabled} title={title} aria-label={ariaLabel ?? title} aria-pressed={pressed ? 'true' : 'false'}>
      {icon && <Icon name={icon} size={15}  />}
      {children}
    </button>
  ;
}

import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import './radio-group.css';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

// RadioGroupItem is usually wrapped in a <label> (clickable row with
// text beside it) -- cloning only DIRECT children leaves it unconnected.
// Always recurse, even after a match.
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

/** Options one under the other (`orientation="horizontal"`: side by side, wrapping). */
export function RadioGroup({ value, defaultValue, onValueChange, disabled, name, orientation = 'vertical', className = '', children }) {
  const [internal, setInternal] = useState(defaultValue ?? null);
  const controlled = value !== undefined;
  const current = controlled ? value : internal;
  const groupName = name || 'vesper-radio-group';

  function select(itemValue) {
    if (disabled) return;
    if (!controlled) setInternal(itemValue);
    onValueChange?.(itemValue);
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type !== RadioGroupItem) return child;
    return cloneElement(child, {
      name: groupName,
      checked: current === child.props.value,
      onChange: () => select(child.props.value),
      disabled: disabled || child.props.disabled,
    });
  });

  const Layout = orientation === 'horizontal' ? Row : Stack;
  return <Layout className={['vesper-radio-group', className].filter(Boolean).join(' ')} role="radiogroup" aria-orientation={orientation} {...(orientation === 'horizontal' && { wrap: true })}>{cloned}</Layout>;
}

export function RadioGroupItem({ value, id, name, checked, onChange, disabled, className = '' }) {
  const ref = useRef(null);
  // Preact/DOM quirk: mounting several radios with the same `name` in the
  // same batch, the declarative `checked` attribute doesn't always "stick"
  // on the one that should be checked. Forcing it via ref post-mount is
  // safe and doesn't depend on mount order.
  useEffect(() => {
    if (ref.current) ref.current.checked = !!checked;
  }, [checked]);

  return <span class={['vesper-radio', className].filter(Boolean).join(' ')}>
      <input ref={ref} type="radio" id={id} name={name} value={value} checked={!!checked} disabled={disabled} onChange={onChange} />
      <span class="vesper-radio-dot"></span>
    </span>;
}

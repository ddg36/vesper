import { h } from 'preact';
import { useState } from 'preact/hooks';
import { cloneElement } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './collapsible.css';

// Trigger/Content can be nested inside a <div> wrapper (e.g. a
// header with title + trigger beside it) -- cloning only DIRECT children
// leaves them without onClick. Always recurse, even after a match (a
// node that matches can have ANOTHER target nested inside).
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

// Same no-Context pattern as Accordion -- clones Trigger/Content passing them
// the open state. The height animation uses the CSS grid-template-rows
// 0fr/1fr trick (no measuring with JS/ResizeObserver -- avoids that whole
// class of bugs, like the infinite loop that happened in Chart).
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

  return <div class={['vesper-collapsible', className].filter(Boolean).join(' ')} data-state={isOpen ? 'open' : 'closed'}>
      {cloned}
    </div>;
}

export function CollapsibleTrigger({ onClick, open, disabled, className = '', children, ...rest }) {
  return <button
      type="button"
      class={['vesper-collapsible-trigger', className].filter(Boolean).join(' ')}
      onClick={onClick}
      disabled={disabled}
      aria-expanded={open ? 'true' : 'false'}
      {...rest}
    >
      {children}
      <Icon name="chevronDown" size={14} class="vesper-collapsible-chevron"  />
    </button>;
}

export function CollapsibleContent({ open, className = '', children }) {
  return <div class="vesper-collapsible-content-wrap" data-state={open ? 'open' : 'closed'}>
      <div class={['vesper-collapsible-content', className].filter(Boolean).join(' ')}>{children}</div>
    </div>;
}

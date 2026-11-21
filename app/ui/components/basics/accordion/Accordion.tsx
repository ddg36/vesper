import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { cloneElement } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './accordion.css';

function toValueList(value, multiple) {
  if (value == null) return [];
  const list = Array.isArray(value) ? value : [value];
  return multiple ? list : list.slice(0, 1);
}

export function Accordion({ multiple = false, defaultValue, value, onValueChange, className = '', children }: {
  multiple?: boolean;
  defaultValue?: string | string[];
  value?: string | string[];
  onValueChange?: (v: string | string[] | null) => void;
  className?: string;
  children?: ComponentChildren;
}) {
  const [internalValue, setInternalValue] = useState(() => toValueList(defaultValue, multiple));
  const controlled = value !== undefined;
  const openValues = controlled ? toValueList(value, multiple) : internalValue;

  function toggle(itemValue: string) {
    const isOpen = openValues.includes(itemValue);
    const next = multiple
      ? (isOpen ? openValues.filter(v => v !== itemValue) : [...openValues, itemValue])
      : (isOpen ? [] : [itemValue]);
    if (!controlled) setInternalValue(next);
    onValueChange?.(multiple ? next : (next[0] ?? null));
  }

  const items = (Array.isArray(children) ? children : [children]).filter(Boolean);
  return (
    <div class={['vesper-accordion', className].filter(Boolean).join(' ')}>
      {items.map((item, i) => cloneElement(item as any, {
        open: openValues.includes((item as any).props.value),
        onToggle: () => toggle((item as any).props.value),
      }))}
    </div>
  );
}

export function AccordionItem({ value, disabled = false, open, onToggle, className = '', children }: {
  value?: string;
  disabled?: boolean;
  open?: boolean;
  onToggle?: () => void;
  className?: string;
  children?: ComponentChildren;
}) {
  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);
  const cls = ['vesper-accordion-item', open ? 'is-open' : '', disabled ? 'is-disabled' : '', className].filter(Boolean).join(' ');
  return (
    <div class={cls}>
      {kids.map((child) => cloneElement(child as any, { open, disabled, onToggle: disabled ? undefined : onToggle }))}
    </div>
  );
}

export function AccordionTrigger({ open, onToggle, disabled, children }: {
  open?: boolean;
  onToggle?: () => void;
  disabled?: boolean;
  children?: ComponentChildren;
}) {
  return (
    <button type="button" class="vesper-accordion-trigger" disabled={!!disabled} aria-expanded={!!open} onClick={onToggle}>
      <span class="vesper-accordion-trigger-label">{children}</span>
      <Icon class={['vesper-accordion-chevron', open ? 'is-open' : ''].filter(Boolean).join(' ')} name="chevronDown" size={14} />
    </button>
  );
}

export function AccordionContent({ open, children }: { open?: boolean; children?: ComponentChildren }) {
  if (!open) return null;
  return <div class="vesper-accordion-content">{children}</div>;
}

import { h } from 'preact';
import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import './toggle.css';

export type ToggleProps = Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'size' | 'children'> & {
  pressed?: boolean;
  defaultPressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
  disabled?: boolean;
  size?: string;
  variant?: string;
  children?: ComponentChildren;
};

export function Toggle({ pressed, defaultPressed = false, onPressedChange, disabled, size = 'default', variant = 'default', className = '', children, ...rest }: ToggleProps) {
  const [internal, setInternal] = useState(defaultPressed);
  const controlled = pressed !== undefined;
  const value = controlled ? pressed : internal;

  function toggle() {
    if (disabled) return;
    const next = !value;
    if (!controlled) setInternal(next);
    onPressedChange?.(next);
  }

  const cls = [
    'vesper-toggle',
    size !== 'default' && `vesper-toggle-${size}`,
    variant !== 'default' && `vesper-toggle-${variant}`,
    value && 'is-pressed',
    className,
  ].filter(Boolean).join(' ');

  return <button {...rest} type="button" class={cls} onClick={toggle} disabled={disabled} aria-pressed={value ? 'true' : 'false'}>
      {children}
    </button>;
}

import { h } from 'preact';
import type { ComponentChildren, JSX } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './button.css';
import './button.gothic.css';

// Own independent implementation -- no longer wraps the old Button
// from ui/components/Button.js (that code is going away). Same CSS classes that
// already live in button.css (vesper-button, vesper-button-primary, etc), designed
// right here in basics/, not imported from outside.
export type ButtonProps = Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'size' | 'icon' | 'children'> & {
  type?: 'button' | 'submit' | 'reset';
  variant?: string;
  size?: string;
  active?: boolean;
  icon?: string;
  iconOnly?: boolean;
  children?: ComponentChildren;
};

export function Button({ type = 'button', onClick, variant, size, active, disabled, title, icon, iconOnly, children, className = '', ...rest }: ButtonProps) {
  if (iconOnly) {
    const cls = [
      'vesper-button vesper-button-icon vesper-icon-button-size',
      size && `vesper-button-${size}`,
      variant && `vesper-button-${variant}`,
      active && 'fx-active',
      disabled && 'opacity-40 cursor-not-allowed pointer-events-none',
      className,
    ].filter(Boolean).join(' ');
    return <button type={type} class={cls} onClick={onClick} disabled={disabled} title={title} aria-pressed={active == null ? undefined : Boolean(active)} {...rest}>
        {icon ? <Icon name={icon} size={16}  /> : children}
      </button>
    ;
  }

  const cls = [
    'vesper-button',
    variant && `vesper-button-${variant}`,
    size && `vesper-button-${size}`,
    !variant && !active && 'fx-hover',
    active && 'fx-active',
    disabled && 'opacity-40 cursor-not-allowed pointer-events-none',
    className,
  ].filter(Boolean).join(' ');

  return <button type={type} class={cls} onClick={onClick} disabled={disabled} title={title} aria-pressed={active == null ? undefined : Boolean(active)} {...rest}>
      {icon && <Icon name={icon} size={16}  />}
      {children}
    </button>
  ;
}

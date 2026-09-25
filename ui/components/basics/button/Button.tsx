import { h } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './button.css';
import './button.gothic.css';

// Own independent implementation -- no longer wraps the old Button
// from ui/components/Button.js (that code is going away). Same CSS classes that
// already live in button.css (vesper-button, vesper-button-primary, etc), designed
// right here in basics/, not imported from outside.
export function Button({ type = 'button', onClick, variant, size, active, disabled, title, icon, iconOnly, children, className = '', ...rest }) {
  if (iconOnly) {
    const cls = [
      'vesper-button vesper-button-icon vesper-icon-button-size',
      variant && `vesper-button-${variant}`,
      active && 'fx-active',
      disabled && 'opacity-40 cursor-not-allowed pointer-events-none',
      className,
    ].filter(Boolean).join(' ');
    return <button type={type} class={cls} onClick={onClick} disabled={disabled} title={title} aria-pressed={active == null ? undefined : String(Boolean(active))} {...rest}>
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

  return <button type={type} class={cls} onClick={onClick} disabled={disabled} title={title} aria-pressed={active == null ? undefined : String(Boolean(active))} {...rest}>
      {icon && <Icon name={icon} size={16}  />}
      {children}
    </button>
  ;
}

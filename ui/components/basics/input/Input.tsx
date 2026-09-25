import { h } from 'preact';
import './input.css';

export function Input({ type = 'text', invalid, className = '', ...rest }) {
  const cls = ['vesper-input', className].filter(Boolean).join(' ');
  return <input type={type} class={cls} aria-invalid={invalid ? 'true' : undefined} {...rest} />;
}

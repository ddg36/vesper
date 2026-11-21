import { h } from 'preact';
import './input.css';

// variant 'ghost': no box until it is focused (a table's cell, a column's
// name); 'title': a page's own title, big and bare (Aurora's note title).
// size 'sm': a small control beside small buttons.
export function Input({ type = 'text', invalid, variant = 'default', size, inputRef, className = '', ...rest }: any) {
  const cls = ['vesper-input', variant !== 'default' && `is-${variant}`, size === 'sm' && 'is-sm', className].filter(Boolean).join(' ');
  return <input type={type} ref={inputRef} class={cls} aria-invalid={invalid ? 'true' : undefined} {...rest} />;
}

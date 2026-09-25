import { h } from 'preact';
import './textarea.css';

export function Textarea({ invalid, className = '', ...rest }) {
  const cls = ['vesper-textarea', className].filter(Boolean).join(' ');
  return <textarea class={cls} aria-invalid={invalid ? 'true' : undefined} {...rest}></textarea>;
}

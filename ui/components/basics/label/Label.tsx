import { h } from 'preact';
import './label.css';

export function Label({ htmlFor, className = '', children }) {
  return <label class={['vesper-label', className].filter(Boolean).join(' ')} for={htmlFor}>{children}</label>;
}

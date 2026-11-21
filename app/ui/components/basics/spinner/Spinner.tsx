import { h } from 'preact';
import './spinner.css';

// label: a few words beside it ("Thinking…"), in the accent -- a wait with a name.
export function Spinner({ size = 16, label = '', className = '' }) {
  const svg = <svg class={label ? 'vesper-spinner' : ['vesper-spinner', className].filter(Boolean).join(' ')} width={size} height={size} viewBox="0 0 24 24" fill="none"
      role={label ? undefined : 'status'} aria-label={label ? undefined : 'Loading'} aria-hidden={label ? 'true' : undefined}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" opacity="0.2" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
    </svg>;
  if (!label) return svg;
  return <span class={['vesper-spinner-labeled', className].filter(Boolean).join(' ')} role="status">{svg}<span>{label}</span></span>;
}

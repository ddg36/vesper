import { h } from 'preact';
import './kbd.css';

export function Kbd({ className = '', children }) {
  return <kbd class={['vesper-kbd', className].filter(Boolean).join(' ')}>{children}</kbd>;
}

export function KbdGroup({ className = '', children }) {
  return <span class={['vesper-kbd-group', className].filter(Boolean).join(' ')}>{children}</span>;
}

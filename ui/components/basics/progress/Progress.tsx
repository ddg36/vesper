import { h } from 'preact';
import './progress.css';

export function Progress({ value = 0, max = 100, className = '' }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return <div class={['vesper-progress', className].filter(Boolean).join(' ')} role="progressbar" aria-valuenow={value} aria-valuemin="0" aria-valuemax={max}>
      <div class="vesper-progress-fill" style={{ width: `${pct}%` }}></div>
    </div>
  ;
}

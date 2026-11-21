import { h } from 'preact';
import './separator.css';

// label: a few words the line runs on both sides of -- a mark in a flow
// ("continued through a compaction"). Horizontal only.
export function Separator({ orientation = 'horizontal', decorative = true, label = null, className = '' }) {
  if (label != null && orientation === 'horizontal') {
    return <div class={['vesper-separator-labeled', className].filter(Boolean).join(' ')} role={decorative ? 'none' : 'separator'}>
        <span class="vesper-separator-label">{label}</span>
      </div>;
  }
  const cls = ['vesper-separator', orientation === 'vertical' && 'vesper-separator-vertical', className].filter(Boolean).join(' ');
  return <div class={cls} role={decorative ? 'none' : 'separator'} aria-orientation={decorative ? undefined : orientation}></div>;
}

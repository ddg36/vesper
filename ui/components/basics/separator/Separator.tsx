import { h } from 'preact';
import './separator.css';

export function Separator({ orientation = 'horizontal', decorative = true, className = '' }) {
  const cls = ['vesper-separator', orientation === 'vertical' && 'vesper-separator-vertical', className].filter(Boolean).join(' ');
  return <div class={cls} role={decorative ? 'none' : 'separator'} aria-orientation={decorative ? undefined : orientation}></div>;
}

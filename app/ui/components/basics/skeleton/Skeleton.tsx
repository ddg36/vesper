import { h } from 'preact';
import './skeleton.css';

export function Skeleton({ className = '', style }) {
  return <div class={['vesper-skeleton', className].filter(Boolean).join(' ')} style={style}></div>;
}

import { h } from 'preact';
import './card.css';
import './card.gothic.css';

export function Card({ size = 'default', className = '', style, children }) {
  const cls = ['vesper-card', size === 'sm' && 'vesper-card-sm', className].filter(Boolean).join(' ');
  return <div class={cls} style={style}>{children}</div>;
}

export function CardHeader({ className = '', children }) {
  return <div class={['vesper-card-header', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function CardTitle({ className = '', children }) {
  return <h3 class={['vesper-card-title', className].filter(Boolean).join(' ')}>{children}</h3>;
}

export function CardDescription({ className = '', children }) {
  return <p class={['vesper-card-description', className].filter(Boolean).join(' ')}>{children}</p>;
}

// Sits in the corner of the header (e.g. action button/menu) -- header switches
// to a 2-column grid when this is present.
export function CardAction({ className = '', children }) {
  return <div class={['vesper-card-action', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function CardContent({ className = '', children }) {
  return <div class={['vesper-card-content', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function CardFooter({ className = '', children }) {
  return <div class={['vesper-card-footer', className].filter(Boolean).join(' ')}>{children}</div>;
}

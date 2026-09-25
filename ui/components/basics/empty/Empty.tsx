import { h } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './empty.css';

export function Empty({ className = '', children }) { return <div class={['vesper-empty', className].filter(Boolean).join(' ')}>{children}</div>; }

export function EmptyHeader({ children }) { return <div class="vesper-empty-header">{children}</div>; }

export function EmptyMedia({ icon, className = '' }) {
  return <div class={['vesper-empty-media', className].filter(Boolean).join(' ')}>{icon && <Icon name={icon} size={22}  />}</div>;
}

export function EmptyTitle({ children }) { return <h3 class="vesper-empty-title">{children}</h3>; }

export function EmptyDescription({ children }) { return <p class="vesper-empty-description">{children}</p>; }

export function EmptyContent({ children }) { return <div class="vesper-empty-content">{children}</div>; }

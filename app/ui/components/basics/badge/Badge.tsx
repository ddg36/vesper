import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './badge.css';

/** `onRemove` makes it a chip with a small remove button (`removeLabel`
 *  for screen readers). `color` (#rrggbb) tints it (a tag's own color).
 *  With `onClick` it is a chip you press: `active` shows it on, `crossed`
 *  shows it as "not this" (a filter that hides). */
export function Badge({ variant = 'default', color, onClick, active, crossed, title, className = '', onRemove, removeLabel = 'Remove', children }: {
  variant?: string; color?: string; onClick?: () => void; active?: boolean; crossed?: boolean; title?: string;
  className?: string; onRemove?: () => void; removeLabel?: string; children?: ComponentChildren;
}) {
  const tinted = color && /^#[0-9a-f]{6}$/i.test(color);
  const cls = ['vesper-badge', tinted ? 'vesper-badge-tinted' : `vesper-badge-${variant}`, onRemove && 'vesper-badge-removable', onClick && 'vesper-badge-button',
    active && 'is-active', crossed && 'is-crossed', className].filter(Boolean).join(' ');
  const style = tinted ? { '--vesper-badge-color': color } : undefined;
  const remove = onRemove && <button type="button" class="vesper-badge-remove" onClick={(e: Event) => { e.stopPropagation(); onRemove(); }} aria-label={removeLabel} title={removeLabel}><Icon name="close" size={11} /></button>;
  if (onClick) {
    return <span class={cls} style={style} title={title} role="button" tabIndex={0} aria-pressed={crossed ? 'mixed' : active ? 'true' : 'false'} onClick={onClick}
      onKeyDown={(e: KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } }}>{children}{remove}</span>;
  }
  return <span class={cls} style={style} title={title}>{children}{remove}</span>;
}

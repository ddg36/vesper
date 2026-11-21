import { h } from 'preact';
import './typography.css';

export function TypographyH1({ children }) { return <h1 class="vesper-typo-h1">{children}</h1>; }

export function TypographyH2({ children }) { return <h2 class="vesper-typo-h2">{children}</h2>; }

export function TypographyH3({ children }) { return <h3 class="vesper-typo-h3">{children}</h3>; }

export function TypographyH4({ children }) { return <h4 class="vesper-typo-h4">{children}</h4>; }

export function TypographyP({ children }) { return <p class="vesper-typo-p">{children}</p>; }

export function TypographyBlockquote({ children }) { return <blockquote class="vesper-typo-blockquote">{children}</blockquote>; }

export function TypographyList({ ordered = false, start, children }: { ordered?: boolean; start?: number; children?: any }) {
  return ordered ? <ol class="vesper-typo-list" start={start}>{children}</ol> : <ul class="vesper-typo-list">{children}</ul>;
}

export function TypographyInlineCode({ children }) { return <code class="vesper-typo-code">{children}</code>; }

export function TypographyLead({ children }) { return <p class="vesper-typo-lead">{children}</p>; }

export function TypographyLarge({ children }) { return <div class="vesper-typo-large">{children}</div>; }

export function TypographySmall({ children }) { return <small class="vesper-typo-small">{children}</small>; }

export function TypographyMuted({ children, className = '', ...rest }: { children?: any; className?: string; [attr: string]: any }) { return <p class={['vesper-typo-muted', className].filter(Boolean).join(' ')} {...rest}>{children}</p>; }

/** A link out of vesper: opens in a new tab, never passes the page on. Only
 *  http(s) addresses are links; anything else (javascript:, data:) is text. */
export function TypographyLink({ href, children }: { href: string; children?: any }) {
  if (!/^https?:\/\//i.test(href ?? '')) return <span class="vesper-typo-link">{children ?? href}</span>;
  return <a class="vesper-typo-link" href={href} target="_blank" rel="noopener noreferrer">{children ?? href}</a>;
}

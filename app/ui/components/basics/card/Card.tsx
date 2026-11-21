import { h } from 'preact';
import { SimpleImage } from '../image/Image.tsx';
import '../image/image.css';
import './card.css';
import './card.gothic.css';

// variant 'portrait': a 2:3 card whose CardImage fills it, the text over a
// shade at the bottom (a character, a cover). `selected` and `favorite` ring
// it; with `onClick` it is a card you pick (Tab, Enter, Space).
export function Card({ size = 'default', variant = 'default', selected = false, favorite = false, onClick, title, className = '', style, children }: any) {
 const cls = ['vesper-card', size === 'sm' && 'vesper-card-sm', variant === 'portrait' && 'vesper-card-portrait', selected && 'is-selected', favorite && 'is-favorite', onClick && 'is-interactive', className].filter(Boolean).join(' ');
 if (!onClick) return <div class={cls} style={style} title={title}>{children}</div>;
 const onKeyDown = (e: KeyboardEvent) => {
 if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
 e.preventDefault();
 onClick(e);
 };
 return <div class={cls} style={style} title={title} role="button" tabIndex={0} aria-pressed={selected || undefined} onClick={onClick} onKeyDown={onKeyDown}>{children}</div>;
}

export function CardHeader({ className = '', children }: any) {
 return <div class={['vesper-card-header', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function CardTitle({ className = '', children }: any) {
 return <h3 class={['vesper-card-title', className].filter(Boolean).join(' ')}>{children}</h3>;
}

export function CardDescription({ className = '', children }: any) {
 return <p class={['vesper-card-description', className].filter(Boolean).join(' ')}>{children}</p>;
}

export function CardAction({ className = '', children }: any) {
 return <div class={['vesper-card-action', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function CardContent({ className = '', children }: any) {
 return <div class={['vesper-card-content', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function CardFooter({ className = '', children }: any) {
 return <div class={['vesper-card-footer', className].filter(Boolean).join(' ')}>{children}</div>;
}

// Nuevo: CardImage reusa basics/image — no <img> suelto
export function CardImage({ src, alt = '', className = '', style, expandable = true,...rest }: any) {
 return (
 <SimpleImage
 src={src}
 alt={alt}
 variant="cover"
 radius="none"
 expandable={expandable}
 className={['vesper-card-image', 'vesper-image', 'is-cover', className].filter(Boolean).join(' ')}
 style={style}
 {...rest}
 />
 );
}

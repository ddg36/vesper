import { h } from 'preact';
import { useState } from 'preact/hooks';
import { cloneElement } from 'preact';
import { Image, ImageSrc, ImageFallback, ImageStatusDot, ImageGroupCount } from '../image/Image.tsx';
import './avatar.css';
import '../image/image.css';

// Avatar ahora reusa basics/image — no inventa <img>
// size: xs 20 · sm 28 · (40) · lg 56 · xl 88; shape 'rounded': a portrait, not a coin.
export function Avatar({ size, shape = 'circle', className = '', children }: any) {
 const [status, setStatus] = useState('loading');
 const kids = (Array.isArray(children)? children : [children]).filter(Boolean);
 return (
 <span class={['vesper-avatar', 'vesper-image', 'is-avatar', `is-status-${status}`, size && `is-${size}`, shape === 'rounded' && 'is-rounded', className].filter(Boolean).join(' ')}>
 {kids.map((child: any) => {
 if (child.type === AvatarImage) {
 if (status === 'error') return null;
 return cloneElement(child, {
 onLoad: () => setStatus('loaded'),
 onError: () => setStatus('error'),
 });
 }
 if (child.type === AvatarFallback) {
 return status === 'loaded'? null : child;
 }
 return child;
 })}
 </span>
 );
}

export function AvatarImage({ src, alt = '', className = '', onLoad, onError,...rest }: any) {
 // Reusa ImageSrc pero con clases de avatar para compat
 return <ImageSrc src={src} alt={alt} className={['vesper-avatar-image', 'vesper-image-src', className].filter(Boolean).join(' ')} onLoad={onLoad} onError={onError} {...rest} />;
}

export function AvatarFallback({ children, className = '' }: any) {
 return <span class={['vesper-avatar-fallback', 'vesper-image-fallback', className].filter(Boolean).join(' ')}>{children}</span>;
}

export function AvatarBadge({ status = 'online', className = '' }: any) {
 return <ImageStatusDot status={status} className={className} />;
}

export function AvatarGroup({ className = '', children }: any) {
 return <div class={['vesper-avatar-group', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function AvatarGroupCount({ children }: any) {
 return <ImageGroupCount>{children}</ImageGroupCount>;
}

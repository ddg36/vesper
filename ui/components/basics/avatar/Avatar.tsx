import { h } from 'preact';
import { useState } from 'preact/hooks';
import { cloneElement } from 'preact';
import './avatar.css';

// Root: checks which children are AvatarImage/AvatarFallback by their `type`
// (the same function, Preact uses it as vnode identity) and decides which
// to show based on whether the image loaded, failed, or is still unknown.
// Same no-Context pattern as Accordion.
export function Avatar({ className = '', children }) {
  const [status, setStatus] = useState('loading'); // loading | loaded | error
  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);

  return <span class={['vesper-avatar', className].filter(Boolean).join(' ')}>
      {kids.map(child => {
        if (child.type === AvatarImage) {
          if (status === 'error') return null;
          return cloneElement(child, {
            onLoad: () => setStatus('loaded'),
            onError: () => setStatus('error'),
          });
        }
        if (child.type === AvatarFallback) {
          return status === 'loaded' ? null : child;
        }
        return child;
      })}
    </span>;
}

export function AvatarImage({ src, alt = '', className = '', onLoad, onError }) {
  return <img class={['vesper-avatar-image', className].filter(Boolean).join(' ')} src={src} alt={alt} onLoad={onLoad} onError={onError} />;
}

export function AvatarFallback({ children }) {
  return <span class="vesper-avatar-fallback">{children}</span>;
}

// Status dot pinned to the corner of the avatar -- Avatar doesn't need to
// know about it; it falls into the "any other child, passthrough" branch
// because it's neither Image nor Fallback.
// `status` maps to vesper's semantic tones (same as Status.js);
// `className` remains available for a custom color that overrides the status.
export function AvatarBadge({ status = 'online', className = '' }) {
  const cls = ['vesper-avatar-badge', `vesper-avatar-badge-${status}`, className].filter(Boolean).join(' ');
  return <span class={cls} title={status}></span>;
}

export function AvatarGroup({ className = '', children }) {
  return <div class={['vesper-avatar-group', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function AvatarGroupCount({ children }) {
  return <span class="vesper-avatar vesper-avatar-group-count">{children}</span>;
}

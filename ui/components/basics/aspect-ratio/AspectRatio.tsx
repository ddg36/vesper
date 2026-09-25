import { h } from 'preact';
import './aspect-ratio.css';

// Native aspect-ratio (modern CSS) instead of the old padding-top hack --
// simpler, and supported by all browsers that run vesper.
export function AspectRatio({ ratio = 16 / 9, className = '', style = '', children }) {
  return <div class={['vesper-aspect-ratio', className].filter(Boolean).join(' ')} style={{ '--vesper-ratio': ratio, ...style }}>
      {children}
    </div>
  ;
}

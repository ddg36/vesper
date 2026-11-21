import { h } from 'preact';
import './scroll-area.css';

// Radix hace el thumb del scrollbar con JS propio; acá alcanza con
// scrollbar nativo pero angosto y con el mismo lenguaje visual de Aurora
// (vía ::-webkit-scrollbar + scrollbar-width para Firefox/Gecko).
export function ScrollArea({ className = '', style, children }) {
  return <div class={['vesper-scroll-area', className].filter(Boolean).join(' ')} style={style}>{children}</div>;
}

export function ScrollBar() { return null; }

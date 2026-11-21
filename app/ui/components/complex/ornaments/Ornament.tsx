import { h } from 'preact';
import './ornament.css';

// Ornaments: decorative one-color SVGs, still or animated, each in
// `ornaments/<name>/<name>.svg`. Painted in `currentColor` through a mask,
// so they take the theme's color; skins use the same files from CSS.
// The caller imports the file it wants:
//   import chain from '/ui/components/complex/ornaments/chain/chain.svg';
//   <Ornament src={chain} width={80} height={40} />
// `repeat` tiles it along the width (a chain, a border strip).
export function Ornament({ src, width = 32, height = width, repeat = false, label }: { src: string; width?: number; height?: number; repeat?: boolean; label?: string }) {
  return (
    <span class={repeat ? 'vesper-ornament is-repeat' : 'vesper-ornament'} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}
      style={{ width, height, maskImage: `url("${src}")` }} />
  );
}

// Vesper Sketch v2.4 - with color + brush + proper layering
import { useState } from 'preact/hooks';
import './sketch.css';
const line = (points: number[]) => points.reduce((s, v, i) => s + (i % 2 ? `,${v}` : ` ${v}`), '').trim();
export function Sketch({ strokes, onStroke, width = 896, height = 1280, label = 'Drawing', className = '', color = '#ff5a9c', brush = 50, preserveAspectRatio = 'xMidYMid meet' }: {
  strokes: number[][]; onStroke: (points: number[]) => void; width?: number; height?: number; label?: string; className?: string; color?: string; brush?: number; preserveAspectRatio?: string;
}) {
  const [current, setCurrent] = useState<number[] | null>(null);
  const point = (e: PointerEvent) => {
    const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    return [Math.round(((e.clientX - box.left) / box.width) * width), Math.round(((e.clientY - box.top) / box.height) * height)];
  };
  const displayBrush = Math.max(2, brush * 0.08);
  return (
    <svg class={['vesper-sketch', className].filter(Boolean).join(' ')} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio={preserveAspectRatio} style={preserveAspectRatio === 'none' ? undefined : { aspectRatio: `${width} / ${height}` }} role="img" aria-label={label}
      onPointerDown={(e: PointerEvent) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); setCurrent(point(e)); }}
      onPointerMove={(e: PointerEvent) => current && setCurrent([...current, ...point(e)])}
      onPointerUp={() => { if (current && current.length > 2) onStroke(current); setCurrent(null); }}
      onPointerLeave={() => { if (current && current.length > 2) onStroke(current); setCurrent(null); }}>
      {strokes.map((s, i) => <polyline key={`s-${i}`} points={line(s)} style={{ stroke: color, strokeWidth: displayBrush }} />)}
      {current && <polyline points={line(current)} style={{ stroke: color, strokeWidth: displayBrush, opacity: 0.8 }} />}
    </svg>
  );
}

import { h } from 'preact';
import { useMemo, useRef } from 'preact/hooks';
import './waveform.css';

export interface WaveSection {
  tag: string;
  at: number;
}

export interface WaveformProps {
  peaks: number[];
  seconds: number;
  sections?: WaveSection[];
  from?: number | null;
  to?: number | null;
  onRangeChange?: (from: number, to: number) => void;
  className?: string;
  height?: number;
  width?: number;
  'aria-label'?: string;
}

export function Waveform({
  peaks = [],
  seconds = 0,
  sections = [],
  from = null,
  to = null,
  onRangeChange,
  className = '',
  height = 60,
  width = 1000,
  'aria-label': ariaLabel = 'Waveform',
}: WaveformProps) {
  const box = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  // Selecting a range changes only the overlay, not thousands of peak nodes.
  const peakNodes = useMemo(() => peaks.map((p, i) => {
    const h = Math.max(1, p * (height - 4));
    return <rect key={i} class="vesper-waveform-peak" x={(i / peaks.length) * width}
      y={(height - h) / 2} width={width / peaks.length} height={h} />;
  }), [peaks, width, height]);

  const at = (e: PointerEvent) => {
    if (!box.current) return 0;
    const r = box.current.getBoundingClientRect();
    const part = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    return part * (seconds || 0);
  };

  const down = (e: PointerEvent) => {
    if (!peaks.length || !onRangeChange) return;
    dragging.current = true;
    const here = at(e);
    onRangeChange(here, here);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const move = (e: PointerEvent) => {
    if (dragging.current && onRangeChange) {
      onRangeChange(from ?? at(e), at(e));
    }
  };

  const up = () => { dragging.current = false; };

  const lo = from !== null && to !== null ? Math.min(from, to) : 0;
  const hi = from !== null && to !== null ? Math.max(from, to) : 0;
  const hasRange = hi - lo >= 0.1;
  const span = (s: number) => (s / (seconds || 1)) * width;

  return (
    <svg
      ref={box}
      class={['vesper-waveform', className].filter(Boolean).join(' ')}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={ariaLabel}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      {peakNodes}
      {hasRange && (
        <rect
          class="vesper-waveform-region"
          x={span(lo)}
          y={0}
          width={span(hi) - span(lo)}
          height={height}
        />
      )}
      {sections.map(s => (
        <g key={`${s.tag}${s.at}`}>
          <line class="vesper-waveform-mark" x1={span(s.at)} x2={span(s.at)} y1={0} y2={height} />
          <text class="vesper-waveform-mark-tag" x={span(s.at) + 4} y={10}>{s.tag}</text>
        </g>
      ))}
    </svg>
  );
}

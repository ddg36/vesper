// One before/after curtain for every viewer. The underlying image keeps its own zoom and pan.
import { useRef } from 'preact/hooks';
import { t } from '/ui/src/i18n.ts';
import type { CompareMode } from './LightboxBar.tsx';
import './lightbox.css';

export function CompareCurtain({ mode, original, position, onPositionChange }: {
  mode: CompareMode; original: any; position: number; onPositionChange: (value: number) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);
  if (mode === 'edited') return null;
  const setAt = (clientX: number) => {
    const box = surface.current?.getBoundingClientRect();
    if (box?.width) onPositionChange(Math.round(Math.max(0, Math.min(100, (clientX - box.left) * 100 / box.width))));
  };
  return (
    <div ref={surface} class="vesper-compare-curtain" data-mode={mode}>
      <div class="vesper-compare-curtain-original" style={{ clipPath: mode === 'split' ? `inset(0 ${100 - position}% 0 0)` : 'none' }}>
        {original}
      </div>
      {mode === 'split' && <>
        <span class="vesper-compare-curtain-label is-before">{t('lightbox.compare.before')}</span>
        <span class="vesper-compare-curtain-label is-after">{t('lightbox.compare.after')}</span>
        <div class="vesper-compare-curtain-divider" style={{ left: `${position}%` }} role="slider" tabIndex={0}
          aria-label={t('lightbox.compare.position')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={position}
          onPointerDown={(e: PointerEvent) => {
            if (e.button !== 0) return;
            e.preventDefault(); e.stopPropagation();
            dragging.current = e.pointerId;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            setAt(e.clientX);
          }}
          onPointerMove={(e: PointerEvent) => { if (dragging.current === e.pointerId) setAt(e.clientX); }}
          onPointerUp={() => { dragging.current = null; }}
          onPointerCancel={() => { dragging.current = null; }}
          onLostPointerCapture={() => { dragging.current = null; }}
          onKeyDown={(e: KeyboardEvent) => {
            const next = e.key === 'ArrowLeft' ? position - 1 : e.key === 'ArrowRight' ? position + 1
              : e.key === 'Home' ? 0 : e.key === 'End' ? 100 : null;
            if (next === null) return;
            e.preventDefault(); e.stopPropagation();
            onPositionChange(Math.max(0, Math.min(100, next)));
          }}><span class="vesper-compare-curtain-grip" aria-hidden="true">⋮⋮</span></div>
      </>}
    </div>
  );
}

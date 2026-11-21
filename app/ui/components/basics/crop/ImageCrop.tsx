import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { clampOffset, coverScale, sourceRect, zoomAt } from './crop.ts';
import './crop.css';

// A picture framed to a fixed shape (`aspect` = width / height): drag it
// (mouse, touch, or the arrow keys on the frame) and zoom it (wheel or the
// slider); Save hands back a PNG of what the frame shows, `outWidth` wide.
const FRAME = 280;
const ZOOM_MAX = 4;

export function ImageCrop({ src, aspect = 1, outWidth = 512, round = false, onCrop, onCancel, zoomLabel = 'Zoom', saveLabel = 'Save', cancelLabel = 'Cancel' }: {
  src: string; aspect?: number; outWidth?: number; round?: boolean;
  onCrop: (png: Blob) => void; onCancel?: () => void;
  zoomLabel?: string; saveLabel?: string; cancelLabel?: string;
}) {
  const fw = aspect >= 1 ? FRAME : Math.round(FRAME * aspect);
  const fh = aspect >= 1 ? Math.round(FRAME / aspect) : FRAME;
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const base = img ? coverScale(img.naturalWidth, img.naturalHeight, fw, fh) : 1;
  const scale = base * zoom;
  const fit = (x: number, y: number, s = scale) => (img ? clampOffset(x, y, img.naturalWidth, img.naturalHeight, s, fw, fh) : { x, y });

  useEffect(() => {
    const i = new Image();
    i.onload = () => {
      const s = coverScale(i.naturalWidth, i.naturalHeight, fw, fh);
      setImg(i);
      setZoom(1);
      setAt({ x: (fw - i.naturalWidth * s) / 2, y: (fh - i.naturalHeight * s) / 2 });
    };
    i.src = src;
  }, [src, fw, fh]);

  const zoomTo = (next: number, px = fw / 2, py = fh / 2) => {
    const z = Math.min(ZOOM_MAX, Math.max(1, next));
    const p = zoomAt(at.x, at.y, base * zoom, base * z, px, py);
    setZoom(z);
    setAt(fit(p.x, p.y, base * z));
  };
  const save = () => {
    if (!img) return;
    const { sx, sy, sw, sh } = sourceRect(at.x, at.y, scale, fw, fh);
    const canvas = document.createElement('canvas');
    canvas.width = outWidth;
    canvas.height = Math.round(outWidth / aspect);
    canvas.getContext('2d')!.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(b => b && onCrop(b), 'image/png');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 20 : 5;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) { e.preventDefault(); setAt(fit(at.x + moves[e.key][0], at.y + moves[e.key][1])); }
    else if (e.key === '+' || e.key === '=') zoomTo(zoom + 0.1);
    else if (e.key === '-') zoomTo(zoom - 0.1);
  };

  return (
    <Stack gap={3} align="center" className="vesper-crop">
      <div class={['vesper-crop-frame', round && 'is-round'].filter(Boolean).join(' ')} style={{ width: `${fw}px`, height: `${fh}px` }} tabIndex={0} role="application" aria-label={zoomLabel}
        onKeyDown={onKeyDown}
        onWheel={(e: WheelEvent) => { e.preventDefault(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); zoomTo(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08), e.clientX - r.left, e.clientY - r.top); }}
        onPointerDown={(e: PointerEvent) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, ox: at.x, oy: at.y }; }}
        onPointerMove={(e: PointerEvent) => { const d = drag.current; if (d) setAt(fit(d.ox + e.clientX - d.x, d.oy + e.clientY - d.y)); }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        {img && <img src={src} alt="" draggable={false} class="vesper-crop-image"
          style={{ width: `${img.naturalWidth}px`, height: `${img.naturalHeight}px`, transform: `translate(${at.x}px, ${at.y}px) scale(${scale})` }} />}
        <span class="vesper-crop-thirds" aria-hidden="true" />
      </div>
      <Row gap={2} w={fw}>
        <Slider value={[zoom]} min={1} max={ZOOM_MAX} step={0.01} label={zoomLabel} format={v => `${Math.round(v * 100)}%`} onValueChange={v => zoomTo(v[0])} className="vesper-crop-zoom" />
      </Row>
      <Row gap={2} justify="end" w={fw}>
        {onCancel && <Button variant="ghost" onClick={onCancel}>{cancelLabel}</Button>}
        <Button variant="primary" disabled={!img} onClick={save}>{saveLabel}</Button>
      </Row>
    </Stack>
  );
}

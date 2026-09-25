// An image over everything: zoom (wheel, buttons, real size), drag to pan,
// quarter turns and mirrors, and saving the edit. `onSave` gets the edited
// image as a data URL; without it, saving downloads it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Portal } from '/ui/components/basics/_shared/Portal.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { NO_EDIT, cssTransform, edited, editedSize, rotate, type Edit } from './edit.ts';
import './lightbox.css';

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** The image's own type when a canvas can write it back, else PNG. */
function mimeOf(src: string) {
  const type = /^data:([^;,]+)/.exec(src)?.[1] ?? '';
  return ['image/png', 'image/jpeg', 'image/webp'].includes(type) ? type : 'image/png';
}

function render(img: HTMLImageElement, edit: Edit, mime: string): string {
  const { width, height } = editedSize(img.naturalWidth, img.naturalHeight, edit);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(width / 2, height / 2);
  ctx.rotate((edit.turns * Math.PI) / 2);
  ctx.scale(edit.flipX ? -1 : 1, edit.flipY ? -1 : 1);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  return canvas.toDataURL(mime, 0.92);
}

export function Lightbox({ src, alt = '', onClose, onSave }: {
  src: string; alt?: string; onClose: () => void; onSave?: (dataUrl: string) => void;
}) {
  const img = useRef<HTMLImageElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [edit, setEdit] = useState<Edit>(NO_EDIT);
  const drag = useRef<{ x: number; y: number } | null>(null);

  const zoomTo = (z: number) => { setZoom(clamp(z)); if (z <= 1) setPan({ x: 0, y: 0 }); };
  const reset = () => { setZoom(1); setPan({ x: 0, y: 0 }); };
  const realSize = () => { const el = img.current; if (el?.offsetWidth) zoomTo(el.naturalWidth / el.offsetWidth); };
  const save = () => {
    const mime = mimeOf(src);
    const url = render(img.current!, edit, mime);
    if (onSave) return onSave(url);
    const link = document.createElement('a');
    link.href = url;
    link.download = `image.${mime.split('/')[1]}`;
    link.click();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === '+' || e.key === '=') setZoom(z => clamp(z * 1.25));
      else if (e.key === '-') setZoom(z => clamp(z / 1.25));
      else if (e.key === '0') reset();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <Portal>
      <div class="vesper-lightbox" role="dialog" aria-modal="true" aria-label={alt || 'Image'}
        onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
        onWheel={(e: WheelEvent) => { e.preventDefault(); zoomTo(zoom * Math.pow(1.1, -e.deltaY / 100)); }}>
        <img ref={img} src={src} alt={alt} draggable={false} class={zoom > 1 ? 'is-zoomed' : ''}
          style={{ transform: cssTransform(edit, zoom, pan) }}
          onPointerDown={(e: PointerEvent) => { if (zoom > 1) { drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }; (e.currentTarget as Element).setPointerCapture(e.pointerId); } }}
          onPointerMove={(e: PointerEvent) => { if (drag.current) setPan({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y }); }}
          onPointerUp={() => { drag.current = null; }} />
        <Row gap={1} className="vesper-lightbox-bar">
          <Button iconOnly size="sm" variant="ghost" icon="zoom-out" title="Zoom out (-)" onClick={() => zoomTo(zoom / 1.25)} />
          <span class="vesper-lightbox-zoom">{Math.round(zoom * 100)}%</span>
          <Button iconOnly size="sm" variant="ghost" icon="zoom-in" title="Zoom in (+)" onClick={() => zoomTo(zoom * 1.25)} />
          <Button iconOnly size="sm" variant="ghost" icon="frame" title="Real size" onClick={realSize} />
          <Button iconOnly size="sm" variant="ghost" icon="minimize" title="Fit (0)" onClick={reset} />
          <Button iconOnly size="sm" variant="ghost" icon="rotate-left" title="Rotate left" onClick={() => setEdit(rotate(edit, -1))} />
          <Button iconOnly size="sm" variant="ghost" icon="rotate-right" title="Rotate right" onClick={() => setEdit(rotate(edit, 1))} />
          <Button iconOnly size="sm" variant="ghost" icon="flip-h" title="Mirror horizontally" onClick={() => setEdit({ ...edit, flipX: !edit.flipX })} />
          <Button iconOnly size="sm" variant="ghost" icon="flip-v" title="Mirror vertically" onClick={() => setEdit({ ...edit, flipY: !edit.flipY })} />
          <Button iconOnly size="sm" variant="ghost" icon={onSave ? 'save' : 'download'} title={onSave ? 'Save changes' : 'Download'}
            disabled={!!onSave && !edited(edit)} onClick={save} />
          <Button iconOnly size="sm" variant="ghost" icon="close" title="Close (Esc)" onClick={onClose} />
        </Row>
      </div>
    </Portal>
  );
}

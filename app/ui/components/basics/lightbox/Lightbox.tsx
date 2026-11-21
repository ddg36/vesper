// An image over everything: zoom (wheel, buttons, real size), drag to pan,
// quarter turns and mirrors, and saving the edit. `onSave` gets the edited
// image as a data URL; without it, saving downloads it. `onPaint` adds a brush
// that hands the image (as it is turned or mirrored) to whoever has a drawing
// board: a basic does not import a module, the page that uses it does.
import { useEffect, useRef, useState } from 'preact/hooks';
import { galleryIndex as findGalleryIndex, galleryKey, galleryStep, kindOfMedia, type MediaItem } from './gallery.ts';
import { Portal } from '/ui/components/basics/_shared/Portal.tsx';
import { LightboxBar } from './LightboxBar.tsx';
import { CompareCurtain } from './CompareCurtain.tsx';
import { combinePng, screenCurtainPixel, sourcePng, type CompareMode } from './compare.ts';
import { imageElementPng, useImageCopy } from './clipboard.ts';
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

export interface LightboxProps {
  src: string; alt?: string; onClose: () => void; onSave?: (dataUrl: string) => void;
  /** The image to draw on, and whether it was turned or mirrored first. */
  onPaint?: (dataUrl: string, edited: boolean) => void;
  /** Ordered media inventory supplied by Chat, ComfyUI or any other feature. */
  gallery?: readonly MediaItem[];
  galleryIndex?: number;
  onGalleryIndexChange?: (index: number) => void;
  /** Supplied internally by the basic Lightbox to its registered editor. */
  onPrevious?: () => void; onNext?: () => void;
  mediaIndex?: number; mediaCount?: number;
  /** Feature actions live in the owning module; the basic renders them. */
  actions?: readonly { icon: string; title: string; onSelect: (item: MediaItem) => void }[];
  actionButtons?: readonly { icon: string; title: string; onClick: () => void }[];
}

let Editor: ((props: LightboxProps) => any) | null = null;

/** An app with an image editor shows it in every lightbox: register it once, when the app starts (a basic does
 *  not import the editors). Without one, the lightbox is the plain viewer. */
export function setLightboxEditor(component: ((props: LightboxProps) => any) | null) { Editor = component; }

export function Lightbox(props: LightboxProps) {
  const { gallery, src, galleryIndex: controlledIndex, onGalleryIndexChange } = props;
  const [internalIndex, setInternalIndex] = useState(() => findGalleryIndex(gallery ?? [], src, controlledIndex));
  // Controlled galleries (e.g. Atelier) update their own selection; otherwise
  // the basic viewer owns the index.
  const position = Math.min(Math.max(0, gallery?.length ? (controlledIndex ?? internalIndex) : 0), Math.max(0, (gallery?.length ?? 1) - 1));
  const selected = gallery?.[position];
  const move = (direction: -1 | 1) => {
    if (!gallery?.length) return;
    const next = galleryStep(position, direction, gallery.length);
    if (next === position) return;
    setInternalIndex(next);
    onGalleryIndexChange?.(next);
  };
  useEffect(() => {
    if (!gallery || gallery.length < 2) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('.vesper-popover-content, .vesper-dropdown-menu-content')) return;
      const direction = galleryKey(event);
      if (direction === null) return;
      event.preventDefault();
      event.stopPropagation();
      move(direction);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [gallery, position, onGalleryIndexChange]);
  const selectedSrc = selected?.src ?? src;
  const inner: LightboxProps = {
    ...props, src: selectedSrc, alt: selected?.alt ?? props.alt,
    onPrevious: gallery && gallery.length > 1 ? () => move(-1) : undefined,
    onNext: gallery && gallery.length > 1 ? () => move(1) : undefined,
    mediaIndex: gallery && gallery.length > 1 ? position : undefined,
    mediaCount: gallery && gallery.length > 1 ? gallery.length : undefined,
    actionButtons: props.actions?.map(action => ({ icon: action.icon, title: action.title,
      onClick: () => action.onSelect(selected ?? { src: selectedSrc, alt: props.alt, kind: kindOfMedia(selectedSrc) }),
    })),
  };
  const kind = selected?.kind ?? kindOfMedia(selectedSrc);
  if (kind === 'video' || kind === 'audio') {
    return <Portal>
      <div class="vesper-lightbox" role="dialog" aria-modal="true" aria-label={inner.alt || kind}
        onMouseDown={(e: any) => { if (e.target === e.currentTarget) { e.stopPropagation(); props.onClose(); } }}>
        <div class="vesper-lightbox-media">
          {kind === 'video'
            ? <video key={selectedSrc} src={selectedSrc} controls playsInline />
            : <audio key={selectedSrc} src={selectedSrc} controls />}
        </div>
        <LightboxBar zoom={1} onPrevious={inner.onPrevious} onNext={inner.onNext}
          mediaIndex={inner.mediaIndex} mediaCount={inner.mediaCount} actions={inner.actionButtons} onClose={props.onClose} />
      </div>
    </Portal>;
  }
  return Editor ? <Editor {...inner} /> : <PlainLightbox {...inner} />;
}

export function PlainLightbox({ src, alt = '', onClose, onSave, onPaint, onPrevious, onNext, mediaIndex, mediaCount, actionButtons }: LightboxProps) {
  const img = useRef<HTMLImageElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [edit, setEdit] = useState<Edit>(NO_EDIT);
  const [compareMode, setCompareMode] = useState<CompareMode>('edited');
  const [divider, setDivider] = useState(50);
  const [ready, setReady] = useState(false);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const imageCopy = useImageCopy(() => {
    if (!img.current) throw new Error('Image not loaded');
    const before = imageElementPng(img.current);
    if (compareMode === 'original') return before;
    const after = sourcePng(render(img.current, edit, 'image/png'));
    if (compareMode === 'edited') return after;
    const stage = img.current.closest('.vesper-lightbox');
    const width = editedSize(img.current.naturalWidth, img.current.naturalHeight, edit).width;
    const pixel = stage ? screenCurtainPixel(divider, stage.getBoundingClientRect(), img.current.getBoundingClientRect(), width) : undefined;
    return Promise.all([before, after]).then(([a, b]) => combinePng(a, b, compareMode, divider, pixel));
  });
  useEffect(() => { setReady(false); setEdit(NO_EDIT); setCompareMode('edited'); setDivider(50); }, [src]);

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
        onMouseDown={(e: any) => { if (e.target === e.currentTarget) { e.stopPropagation(); onClose(); } }}
        onClick={(e: any) => e.stopPropagation()}
        onWheel={(e: WheelEvent) => { e.preventDefault(); zoomTo(zoom * Math.pow(1.1, -e.deltaY / 100)); }}>
        <img ref={img} src={src} alt={alt} draggable={false} class={zoom > 1 ? 'is-zoomed' : ''}
          onLoad={() => setReady(true)} onError={() => setReady(false)}
          style={{ transform: cssTransform(edit, zoom, pan) }}
          onPointerDown={(e: PointerEvent) => { if (zoom > 1) { drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }; (e.currentTarget as Element).setPointerCapture(e.pointerId); } }}
          onPointerMove={(e: PointerEvent) => { if (drag.current) setPan({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y }); }}
          onPointerUp={() => { drag.current = null; }} />
        {ready && <CompareCurtain mode={compareMode} position={divider} onPositionChange={setDivider} original={
          <div class="vesper-lightbox-compare-original">
            <img src={src} alt="" draggable={false} style={{ transform: cssTransform(NO_EDIT, zoom, pan) }} />
          </div>
        } />}
        <LightboxBar zoom={zoom} onPrevious={onPrevious} onNext={onNext} mediaIndex={mediaIndex} mediaCount={mediaCount} actions={actionButtons} onZoomOut={() => zoomTo(zoom / 1.25)} onZoomIn={() => zoomTo(zoom * 1.25)} onRealSize={realSize} onFit={reset}
          onRotate={turns => setEdit(rotate(edit, turns))} onFlip={axis => setEdit(axis === 'x' ? { ...edit, flipX: !edit.flipX } : { ...edit, flipY: !edit.flipY })}
          onPaint={onPaint && (() => onPaint(render(img.current!, edit, mimeOf(src)), edited(edit)))}
          onSave={save} saveIcon={onSave ? 'save' : 'download'} saveTitle={onSave ? 'Save changes' : 'Download'} saveDisabled={!!onSave && !edited(edit)}
          onCopy={imageCopy.copy} copyDisabled={!ready || imageCopy.copying} copyStatus={imageCopy.status}
          compareMode={compareMode} onCompareMode={setCompareMode} compareDisabled={!ready}
          onTools={() => {}} onClose={onClose} />
      </div>
    </Portal>
  );
}

/** An image in a page (a note's figure, a message's picture): a
 *  thumbnail; a click opens it in the Lightbox. */
export function LightboxImage({ src, alt = '', title = 'Open', className = '' }: { src: string; alt?: string; title?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <img class={['vesper-lightbox-thumb', className].filter(Boolean).join(' ')} src={src} alt={alt} title={title} loading="lazy" onClick={() => setOpen(true)} />
      {open && <Lightbox src={src} alt={alt} onClose={() => setOpen(false)} />}
    </>
  );
}

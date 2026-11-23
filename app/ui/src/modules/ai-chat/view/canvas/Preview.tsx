// A canvas's page in a sandboxed frame at a width. The bridge inside it
// (scripts/canvas/files.ts) reports its console and, while picking, the
// element the person clicks; drawing leaves strokes over it for an
// instruction. Messages are taken only from this panel's own frame.
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Sketch } from '/ui/components/basics/sketch/Sketch.tsx';
import { frameTask } from '/ui/components/basics/_shared/frameTask.ts';
import { t } from '../../../../i18n';

export type Width = 'fill' | 375 | 768 | 1366;
export interface ConsoleLine { level: 'log' | 'info' | 'warn' | 'error'; text: string }
export interface Picked { line: number; tag: string; text: string }
/** A picture of the page (or why there is none), `width` px wide. */
export interface Shot { image?: string; error?: string; width: number }

const SANDBOX = 'allow-scripts';

export function useRoom<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);
  const [room, setRoom] = useState({ w: 800, h: 600 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measure synchronously: effects and ResizeObserver can be delayed in a
    // background tab, otherwise the preview keeps the fictitious 800x600 room.
    const measure = () => {
      const w = Math.max(1, Math.floor(el.clientWidth));
      const h = Math.max(1, Math.floor(el.clientHeight));
      setRoom(old => old.w === w && old.h === h ? old : { w, h });
    };
    measure();
    // Layout can oscillate while a resizable dock settles. Use the shared
    // frame coalescer so only the final geometry reaches the iframe each frame.
    const task = frameTask(measure);
    const seen = new ResizeObserver(task.schedule);
    seen.observe(el);
    return () => { seen.disconnect(); task.cancel(); };
  }, []);
  return [ref, room] as const;
}

/** A window of its own: a blank page holding the same sandboxed frame. */
export function openWindow(doc: string) {
  const win = window.open('', '_blank');
  if (!win) return;
  win.opener = null;
  win.document.title = 'vesper preview';
  win.document.body.style.margin = '0';
  const frame = win.document.createElement('iframe');
  frame.setAttribute('sandbox', SANDBOX);
  frame.srcdoc = doc;
  frame.style.cssText = 'border:0;width:100vw;height:100vh;display:block;background:#fff';
  win.document.body.append(frame);
}

const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--vesper-accent').trim() || '#8b5cf6';

// ponytail: strokes are drawn where the page sat unscrolled; a page scrolled
// inside the frame puts them off (keep the frame's scroll with them if it matters).
/** The person's strokes (in the shown screen's pixels) drawn over a picture of the page. */
async function annotate(image: string, strokes: number[][], shownWidth: number, color: string): Promise<string> {
  const img = new Image();
  img.src = image;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const g = canvas.getContext('2d')!;
  g.drawImage(img, 0, 0);
  const k = img.width / Math.max(1, shownWidth);
  g.strokeStyle = color;
  g.lineWidth = Math.max(3, 3.5 * k);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const s of strokes) {
    g.beginPath();
    for (let i = 0; i + 1 < s.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, s[i] * k, s[i + 1] * k);
    g.stroke();
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}

// ponytail: UI Studio's Code preview has its own scaled Screen; share one
// when the canvas becomes a UI Studio pane (docs/ideas.md § Canvas × UI Studio).
/** A page at the selected physical viewport width. The stage scrolls instead
 * of shrinking desktop-width previews into an unreadable miniature. */
export function Screen({ doc, width, room, frameRef, onLoad, children, fit = true }: {
  doc: string; width: number; room: { w: number; h: number }; fit?: boolean;
  frameRef?: { current: HTMLIFrameElement | null }; onLoad?: () => void; children?: any;
}) {
  // Variant thumbnails still fit; the interactive page scrolls at 1:1.
  const scale = fit ? Math.min(1, room.w / Math.max(1, width)) : 1;
  const height = fit ? Math.max(1, room.h) : Math.max(room.h, width > room.w ? 640 : room.h);
  return (
    <div class="vesper-canvas-screen" style={{ width: Math.max(1, Math.round(width * scale)) + 'px', height: Math.max(1, height) + 'px', flexShrink: 0 }}>
      <iframe ref={frameRef} class="vesper-canvas-page" sandbox={SANDBOX} srcdoc={doc} title={t('canvas.preview')} onLoad={onLoad}
        style={{ width: Math.max(1, width) + 'px', height: Math.max(1, height / scale) + 'px', transform: 'scale(' + scale + ')' }} />
      {children}
    </div>
  );
}

/** An image (an SVG sketch) as a PNG data: URL, which every model reads. */
export async function toPng(url: string, width = 1200): Promise<string> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const scale = Math.min(1, width / Math.max(1, img.naturalWidth || width));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((img.naturalWidth || width) * scale);
  canvas.height = Math.round((img.naturalHeight || width * 0.6) * scale);
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

export function PagePreview({ doc, width, picking = false, drawing = false, panning = false, strokes = [], shoot = null, onStroke, onPick, onConsole, onShot }: {
  doc: string; width: Width; picking?: boolean; drawing?: boolean; panning?: boolean; strokes?: number[][];
  /** Ask the page for its picture (a new `n` each time); `annotate` draws the person's strokes on it. */
  shoot?: { n: number; annotate: boolean } | null;
  onStroke?: (points: number[]) => void; onPick?: (picked: Picked) => void; onConsole?: (line: ConsoleLine) => void; onShot?: (shot: Shot) => void;
}) {
  const [ref, room] = useRoom();
  const frame = useRef<HTMLIFrameElement | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const panDown = (e: PointerEvent) => {
    const scroller = ref.current;
    if (!scroller) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, left: scroller.scrollLeft, top: scroller.scrollTop };
  };
  const panMove = (e: PointerEvent) => {
    const start = drag.current;
    const scroller = ref.current;
    if (!start || !scroller) return;
    scroller.scrollLeft = start.left - (e.clientX - start.x);
    scroller.scrollTop = start.top - (e.clientY - start.y);
  }; 
  const handlers = useRef({ onPick, onConsole, onShot, strokes, shoot, shownWidth: 0 });
  useEffect(() => {
    const listen = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data?.vesperCanvas;
      if (m?.type === 'console') handlers.current.onConsole?.({ level: m.level, text: String(m.text) });
      else if (m?.type === 'pick') handlers.current.onPick?.({ line: Number(m.line), tag: String(m.tag), text: String(m.text ?? '') });
      else if (m?.type === 'snapshot') {
        const { onShot: done, strokes: ink, shoot: asked, shownWidth } = handlers.current;
        if (!m.image) done?.({ error: String(m.error ?? 'snapshot'), width: Number(m.width) });
        else if (asked?.annotate && ink.length) annotate(m.image, ink, shownWidth, accent()).then(image => done?.({ image, width: Number(m.width) }), () => done?.({ image: m.image, width: Number(m.width) }));
        else done?.({ image: m.image, width: Number(m.width) });
      }
    };
    addEventListener('message', listen);
    return () => removeEventListener('message', listen);
  }, []);
  // The page only knows it is picking when told; a reload forgets, so tell it again.
  const tell = () => frame.current?.contentWindow?.postMessage({ vesperCanvas: { type: 'pick', on: picking, color: accent() } }, '*');
  useEffect(tell, [picking]);
  useEffect(() => { if (shoot) frame.current?.contentWindow?.postMessage({ vesperCanvas: { type: 'snapshot' } }, '*'); }, [shoot?.n]);
  const w = width === 'fill' ? room.w : width;
  const shown = { w, h: Math.max(room.h, w > room.w ? 640 : room.h) };
  handlers.current = { onPick, onConsole, onShot, strokes, shoot, shownWidth: shown.w };
  return (
    <Stack gap={0} grow minH={0} minW={0} align="start" class={['vesper-canvas-stage', picking && 'is-picking', drawing && 'is-drawing', panning && 'is-panning'].filter(Boolean).join(' ')} elRef={ref}>
      <Screen doc={doc} width={w} room={room} fit={false} frameRef={frame} onLoad={tell}>
        {panning && <div class="vesper-canvas-pan-layer" aria-label={t('canvas.pan')}
          onPointerDown={panDown} onPointerMove={panMove}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
          onWheel={(e: WheelEvent) => { e.preventDefault(); if (ref.current) { ref.current.scrollLeft += e.deltaX; ref.current.scrollTop += e.deltaY; } }} />}
        {(drawing || strokes.length > 0) && (
          <Sketch className={`vesper-canvas-sketch${drawing ? ' is-on' : ''}`} strokes={strokes} onStroke={s => onStroke?.(s)}
            width={Math.max(1, shown.w)} height={Math.max(1, shown.h)} label={t('canvas.draw')} />
        )}
      </Screen>
    </Stack>
  );
}

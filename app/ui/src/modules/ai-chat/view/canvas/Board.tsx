// The Board: an endless surface where frames are live artifacts (a page,
// an image, a sticky note from the agent), arrows tie a variant to where
// it came from, and the person draws over any of it to point. Drag the
// background to move, the wheel to zoom around the pointer.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Sketch } from '/ui/components/basics/sketch/Sketch.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { SimpleImage } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { t } from '../../../../i18n';
import { type Arrow, type Camera, fit, type Frame, zoomAt } from '../../scripts/canvas/board';
import { useRoom } from './Preview';

// The drawing layer covers this world box (enough for every fixture board).
const WORLD = { x: -2000, y: -1500, w: 8000, h: 5000 };
const SANDBOX = 'allow-scripts';

export function Board({ frames, arrows = [], strokes, drawing, onDrawing, onStroke }: {
  frames: Frame[]; arrows?: Arrow[]; strokes: number[][]; drawing: boolean;
  onDrawing: (on: boolean) => void; onStroke: (points: number[]) => void;
}) {
  const [ref, room] = useRoom();
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, zoom: 0.5 });
  // Until the person moves or zooms, the board keeps everything framed as its room settles.
  const touched = useRef(false);
  const drag = useRef<{ x: number; y: number; cam: Camera } | null>(null);
  // Navigation is the default: sandboxed iframes swallow wheel/pointer events.
  // Hand mode captures them; switch it off to interact with embedded pages.
  const [panning, setPanning] = useState(!drawing);
  useEffect(() => { if (drawing) setPanning(false); }, [drawing]);
  const boxes = frames.map(f => ({ x: f.x, y: f.y, w: f.w, h: f.h }));
  const reframe = () => setCam(fit(boxes, room, 48));
  useEffect(() => { if (!touched.current) reframe(); }, [room.w, room.h, frames.length]);

  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    touched.current = true;
    if (e.ctrlKey || e.metaKey) {
      const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setCam(c => zoomAt(c, Math.exp(-e.deltaY * 0.0015), e.clientX - box.left, e.clientY - box.top));
    } else {
      // Trackpad / mouse wheel pans in either direction; Ctrl+wheel zooms.
      setCam(c => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
    }
  };
  const down = (e: PointerEvent) => {
    if (drawing || (!panning && (e.target as HTMLElement).closest('.vesper-board-frame, button'))) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    touched.current = true;
    drag.current = { x: e.clientX, y: e.clientY, cam };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (d) setCam({ ...d.cam, x: d.cam.x + e.clientX - d.x, y: d.cam.y + e.clientY - d.y });
  };
  const center = (f: Frame) => ({ x: f.x + f.w / 2, y: f.y + f.h / 2 });
  const byId = new Map(frames.map(f => [f.id, f]));

  return (
    <div class={`vesper-board${drawing ? ' is-drawing' : ''}${drag.current ? ' is-dragging' : ''}`} ref={ref}
      onWheel={wheel} onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <div class="vesper-board-world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})` }}>
        <svg class="vesper-board-arrows" style={{ left: `${WORLD.x}px`, top: `${WORLD.y}px` }} width={WORLD.w} height={WORLD.h} viewBox={`${WORLD.x} ${WORLD.y} ${WORLD.w} ${WORLD.h}`}>
          <defs><marker id="vesper-board-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" /></marker></defs>
          {arrows.map(a => {
            const from = byId.get(a.from), to = byId.get(a.to);
            if (!from || !to) return null;
            const p = center(from), q = center(to);
            const x1 = p.x + (q.x > p.x ? from.w / 2 : -from.w / 2), x2 = q.x + (q.x > p.x ? -to.w / 2 : to.w / 2);
            return <path key={`${a.from}-${a.to}`} d={`M${x1} ${p.y} C${(x1 + x2) / 2} ${p.y} ${(x1 + x2) / 2} ${q.y} ${x2} ${q.y}`} marker-end="url(#vesper-board-head)" />;
          })}
        </svg>
        {frames.map(f => (
          <div key={f.id} class={`vesper-board-frame is-${f.kind}`} style={{ left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` }}>
            <div class="vesper-board-frame-title"><Icon name={f.kind === 'note' ? 'note' : f.kind === 'image' ? 'image' : 'globe'} size={14} />{f.title}{f.by && <span class="vesper-board-by">{f.by}</span>}</div>
            {f.kind === 'page' && <iframe class="vesper-board-page" sandbox={SANDBOX} srcdoc={f.body} title={f.title} />}
            {f.kind === 'image' && <SimpleImage className="vesper-board-image" src={f.body} alt={f.title} expandable={true} radius="md" />}
            {f.kind === 'note' && <p class="vesper-board-note">{f.body}</p>}
          </div>
        ))}
        {(drawing || strokes.length > 0) && (
          <div class={`vesper-board-ink${drawing ? ' is-on' : ''}`} style={{ left: `${WORLD.x}px`, top: `${WORLD.y}px`, width: `${WORLD.w}px`, height: `${WORLD.h}px` }}>
            <Sketch strokes={strokes} onStroke={onStroke} width={WORLD.w} height={WORLD.h} label={t('canvas.draw')} className="vesper-board-sketch" />
          </div>
        )}
      </div>
      {panning && <div class="vesper-board-pan-overlay" aria-label={t('canvas.pan')} />}
      <Row gap={1} className="vesper-board-tools">
        <Toggle pressed={panning} onPressedChange={(on: boolean) => { setPanning(on); if (on) onDrawing(false); }} title={t('canvas.pan')}><Icon name="hand" size={15} /></Toggle>
        <Toggle pressed={drawing} onPressedChange={(on: boolean) => { onDrawing(on); if (on) setPanning(false); }} title={t('canvas.draw_title')}><Icon name="brush" size={15} /><span>{t('canvas.draw')}</span></Toggle>
        <Button iconOnly size="sm" variant="ghost" icon="zoomOut" title={t('canvas.zoom_out')} onClick={() => { touched.current = true; setCam(c => zoomAt(c, 1 / 1.25, room.w / 2, room.h / 2)); }} />
        <span class="vesper-board-zoom">{Math.round(cam.zoom * 100)}%</span>
        <Button iconOnly size="sm" variant="ghost" icon="zoomIn" title={t('canvas.zoom_in')} onClick={() => { touched.current = true; setCam(c => zoomAt(c, 1.25, room.w / 2, room.h / 2)); }} />
        <Button iconOnly size="sm" variant="ghost" icon="maximize" title={t('canvas.fit')} onClick={reframe} />
      </Row>
    </div>
  );
}

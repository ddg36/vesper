import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { zoomAround } from '/ui/components/basics/board/board.ts';
import { CompareCurtain } from '../lightbox/CompareCurtain.tsx';
import { LightboxBar } from '../lightbox/LightboxBar.tsx';
import { useImageCopy } from '../lightbox/clipboard.ts';
import { combinePng, screenCurtainPixel, sourcePng, type CompareMode } from '../lightbox/compare.ts';
import './image.css';

export type ImageTaskStatus = 'idle' | 'thinking' | 'writing-prompt' | 'drawing-image' | 'processing' | 'done' | 'error';

export interface ImageCompareSource { src: string; title?: string; alt?: string; }

export interface ImageItem {
  id?: string;
  src: string;
  thumb?: string;
  alt?: string;
  title?: string;
  subtitle?: string;
  badge?: string;
  meta?: Record<string, unknown>;
  compare?: ImageCompareSource;
  transparent?: boolean;
  status?: ImageTaskStatus;
  statusText?: string;
  streamText?: string;
  progress?: number;
}

function clamp(n: number, min: number, max: number) { return Math.max(min, Math.min(max, n)); }

function taskClass(status?: ImageTaskStatus) { return status && status !== 'idle' ? `is-task-${status}` : ''; }

function formatMetaValue(v: unknown) {
  if (v === true) return 'yes';
  if (v === false) return 'no';
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function ImageFilmstrip({ items, index = 0, onSelect, className = '', ...rest }: any) {
  const list: ImageItem[] = Array.isArray(items) ? items : [];
  const refs = useRef<any[]>([]);
  useEffect(() => {
    const el = refs.current[Number(index) || 0];
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [index, list.length]);
  if (!list.length) return null;
  return (
    <div class={['vesper-image-filmstrip', className].filter(Boolean).join(' ')} {...rest}>
      {list.map((it, i) => (
        <button
          key={it.id || `${it.src}-${i}`}
          ref={(el: any) => { refs.current[i] = el; }}
          type='button'
          class={['vesper-image-filmstrip-item', i === Number(index) ? 'is-active' : ''].filter(Boolean).join(' ')}
          title={it.title || it.alt || ''}
          onClick={() => onSelect?.(i)}
        >
          <img src={it.thumb || it.src} alt='' />
          {it.badge ? <span class='vesper-image-filmstrip-badge'>{it.badge}</span> : null}
          {it.status && it.status !== 'idle' ? <span class={`vesper-image-filmstrip-dot is-task-${it.status}`} /> : null}
        </button>
      ))}
    </div>
  );
}

export function ImageMetaPanel({ item, rows, title, subtitle, className = '', ...rest }: any) {
  const metaRows = rows ?? Object.entries(item?.meta ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => ({ label: k, value: formatMetaValue(v) }));
  if (item?.statusText) metaRows.push({ label: 'status', value: String(item.statusText) });
  if (typeof item?.progress === 'number') metaRows.push({ label: 'progress', value: `${item.progress}%` });
  const heading = title ?? item?.title ?? item?.alt ?? '';
  const sub = subtitle ?? item?.subtitle ?? '';
  if (!heading && !sub && !metaRows.length) return null;
  return (
    <div class={['vesper-image-meta', className].filter(Boolean).join(' ')} {...rest}>
      {(heading || sub) && (
        <div class='vesper-image-meta-head'>
          {heading ? <strong>{heading}</strong> : null}
          {sub ? <span>{sub}</span> : null}
        </div>
      )}
      {metaRows.length ? (
        <dl class='vesper-image-meta-list'>
          {metaRows.map((r: any, i: number) => (
            <div key={r.label || i} class='vesper-image-meta-row'>
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

export function ImageCompareSlider({ left, right, leftTitle = 'before', rightTitle = 'after', value = 50, onValueChange, className = '', ...rest }: any) {
  const [v, setV] = useState(clamp(Number(value) || 0, 0, 100));
  const shown = onValueChange ? clamp(Number(value) || 0, 0, 100) : v;
  const set = (next: number) => onValueChange ? onValueChange(next) : setV(next);
  return (
    <div class={['vesper-image-compare', className].filter(Boolean).join(' ')} {...rest}>
      <div class='vesper-image-compare-pane is-base'><img src={right} alt={rightTitle} /></div>
      <CompareCurtain mode='split' position={shown} onPositionChange={set} original={
        <div class='vesper-image-compare-pane is-top'><img src={left} alt={leftTitle} /></div>
      } />
    </div>
  );
}

export type AnnotationTool = 'pen' | 'marker' | 'eraser';

export interface AnnotationStroke {
  id: string;
  tool: AnnotationTool;
  color: string;
  width: number;
  points: number[];
}

export interface ImageDrawContext {
  item: ImageItem;
  index: number;
  active: boolean;
  setActive: (active: boolean) => void;
  strokes: AnnotationStroke[];
  setStrokes: (strokes: AnnotationStroke[]) => void;
  tool: AnnotationTool;
  setTool: (tool: AnnotationTool) => void;
  color: string;
  setColor: (color: string) => void;
  width: number;
  setWidth: (width: number) => void;
  undo: () => void;
  clear: () => void;
  canUndo: boolean;
}
function annLine(points: number[]) { return points.reduce((s, v, i) => s + (i % 2 ? `,${v}` : ` ${v}`), '').trim(); }
function newAnnId() { return Math.random().toString(36).slice(2, 10); }
function eraseNear(strokes: AnnotationStroke[], p: number[], radius: number) {
  return strokes.filter(s => {
    for (let i = 0; i < s.points.length; i += 2) {
      if (Math.hypot(s.points[i] - p[0], s.points[i + 1] - p[1]) < radius) return false;
    }
    return true;
  });
}
export function ImageViewer({ open, onOpenChange, items, index = 0, onIndexChange, loop = true, checker = true, actions, side, footer, headerExtra, status, statusText, streamText, progress, compareMode = 'off', onCompareModeChange, annotate = false, annotations, onAnnotationsChange, drawLayer, onTools, toolsActive = false, className = '', ...rest }: any) {
  const list: ImageItem[] = Array.isArray(items) ? items : [];
  const safeIndex = clamp(Number(index) || 0, 0, Math.max(0, list.length - 1));
  const item = list[safeIndex];
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [chk, setChk] = useState(Boolean(checker));
  const [cmp, setCmp] = useState<CompareMode>(compareMode === 'slider' || compareMode === 'side' ? 'split' : compareMode === 'original' ? 'original' : 'edited');
  const [divider, setDivider] = useState(50);
  const drag = useRef<any>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const shownImageRef = useRef<HTMLImageElement>(null);
  const imageCopy = useImageCopy(() => {
    if (!item) throw new Error('No image selected');
    const after = sourcePng(item.src);
    if (cmp === 'edited' || !item.compare?.src) return after;
    const stage = stageRef.current, shown = shownImageRef.current;
    const pixel = stage && shown ? screenCurtainPixel(divider, stage.getBoundingClientRect(), shown.getBoundingClientRect(), shown.naturalWidth) : undefined;
    return Promise.all([sourcePng(item.compare.src), after]).then(([before, current]) => combinePng(before, current, cmp, divider, pixel));
  });
  const [annotating, setAnnotating] = useState(false);
  const [annTool, setAnnTool] = useState<AnnotationTool>('pen');
  const [annColor, setAnnColor] = useState('#ff5a9c');
  const [annWidth, setAnnWidth] = useState(4);
  const [ann, setAnn] = useState<AnnotationStroke[]>(annotations ?? []);
  const [annPast, setAnnPast] = useState<AnnotationStroke[][]>([]);
  const [annDraft, setAnnDraft] = useState<number[] | null>(null);
  const annDrag = useRef(false);
  const annRef = useRef<AnnotationStroke[]>(ann);
  annRef.current = ann;

  function move(delta: number) {
    if (!list.length) return;
    let n = safeIndex + delta;
    if (loop) n = (n + list.length) % list.length;
    else n = clamp(n, 0, list.length - 1);
    onIndexChange?.(n);
  }

  /** Zoom to `next` around (sx, sy), measured from the stage's centre (0, 0: the centre itself). */
  function zoom(next: number, sx = 0, sy = 0) {
    const view = zoomAround({ x: pos.x, y: pos.y, z: scale }, sx, sy, next / scale, { min: 1, max: 8 });
    setScale(view.z);
    setPos(view.z === 1 ? { x: 0, y: 0 } : { x: view.x, y: view.y });
  }

  function setCompareMode(next: CompareMode) {
    setCmp(next);
    onCompareModeChange?.(next);
  }

  useEffect(() => { if (!open) { setScale(1); setPos({ x: 0, y: 0 }); drag.current = null; } }, [open]);
  useEffect(() => { setChk(Boolean(checker)); }, [checker]);
  useEffect(() => { setCmp(compareMode === 'slider' || compareMode === 'side' ? 'split' : compareMode === 'original' ? 'original' : 'edited'); }, [compareMode]);
  useEffect(() => { setDivider(50); }, [safeIndex]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onOpenChange?.(false); return; }
      if (e.key === 'ArrowRight') { move(1); return; }
      if (e.key === 'ArrowLeft') { move(-1); return; }
      if (e.key === '0') { zoom(1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, safeIndex, list.length, loop]);

  useEffect(() => { if (annotations) { setAnn(annotations); annRef.current = annotations; } }, [annotations]);

  function commitAnn(next: AnnotationStroke[], push = true) {
    if (push) setAnnPast(p => [...p, annRef.current].slice(-50));
    annRef.current = next;
    setAnn(next);
    onAnnotationsChange?.(next);
  }
  function undoAnn() {
    if (!annPast.length) return;
    const prev = annPast[annPast.length - 1];
    setAnnPast(p => p.slice(0, -1));
    annRef.current = prev;
    setAnn(prev);
    onAnnotationsChange?.(prev);
  }
  function clearAnn() { commitAnn([], true); }
  function annPoint(e: any) {
    const r = e.currentTarget.getBoundingClientRect();
    return [clamp(((e.clientX - r.left) / r.width) * 100, 0, 100), clamp(((e.clientY - r.top) / r.height) * 100, 0, 100)];
  }
  function annDown(e: any) {
    const p = annPoint(e);
    if (annTool === 'eraser') {
      annDrag.current = true;
      commitAnn(eraseNear(annRef.current, p, Math.max(2, annWidth / 2)), true);
      return;
    }
    setAnnDraft([p[0], p[1]]);
  }
  function annMove(e: any) {
    const p = annPoint(e);
    if (annTool === 'eraser') {
      if (annDrag.current) {
        const next = eraseNear(annRef.current, p, Math.max(2, annWidth / 2));
        if (next.length !== annRef.current.length) commitAnn(next, false);
      }
      return;
    }
    if (annDraft) setAnnDraft([...annDraft, p[0], p[1]]);
  }
  function annUp() {
    if (annTool === 'eraser') { annDrag.current = false; return; }
    if (annDraft && annDraft.length > 2) commitAnn([...annRef.current, { id: newAnnId(), tool: annTool, color: annColor, width: annWidth, points: annDraft }], true);
    setAnnDraft(null);
  }
  if (!open || !item) return null;

  const effStatus = status ?? item.status ?? 'idle';
  const effText = statusText ?? item.statusText ?? (effStatus === 'writing-prompt' ? 'Writing prompt...' : effStatus === 'drawing-image' ? 'Drawing image...' : effStatus === 'error' ? 'Error' : '');
  const effStream = streamText ?? item.streamText ?? '';
  const effProgress = progress ?? item.progress;
  const canCompare = Boolean(item.compare);
  const showCompare = canCompare && cmp !== 'edited';

  const drawCtx: ImageDrawContext = {
    item,
    index: safeIndex,
    active: annotating,
    setActive: setAnnotating,
    strokes: ann,
    setStrokes: (next: AnnotationStroke[]) => commitAnn(next, true),
    tool: annTool,
    setTool: setAnnTool,
    color: annColor,
    setColor: setAnnColor,
    width: annWidth,
    setWidth: setAnnWidth,
    undo: undoAnn,
    clear: clearAnn,
    canUndo: annPast.length > 0,
  };

  const onWheel = (e: any) => {
    const box = e.currentTarget.getBoundingClientRect();
    zoom(scale * (e.deltaY < 0 ? 1.12 : 0.89), e.clientX - (box.left + box.width / 2), e.clientY - (box.top + box.height / 2));
  };
  const onPointerDown = (e: any) => {
    if (scale <= 1 || e.target?.tagName === 'INPUT' || e.target?.tagName === 'BUTTON') return;
    drag.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: any) => { if (!drag.current) return; setPos({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y }); };
  const endDrag = () => { drag.current = null; };

  return (
    <div class={['vesper-image-viewer', taskClass(effStatus), className].filter(Boolean).join(' ')} role='dialog' aria-modal='true' onClick={(e: any) => { if (e.target === e.currentTarget) onOpenChange?.(false); }} {...rest}>
      <div class='vesper-image-viewer-backdrop' />
      <div class='vesper-image-viewer-panel'>
        <header class='vesper-image-viewer-header'>
          <button type='button' class='vesper-image-viewer-nav' title='Previous' onClick={() => move(-1)}>←</button>
          <div class='vesper-image-viewer-heading'>
            <strong>{item.title || item.alt || 'Image'}</strong>
            {item.subtitle ? <span>{item.subtitle}</span> : null}
            <span class='vesper-image-viewer-count'>{safeIndex + 1} / {list.length}</span>
            {item.badge ? <span class='vesper-image-badge is-token'>{item.badge}</span> : null}
          </div>
          <button type='button' class='vesper-image-viewer-nav' title='Next' onClick={() => move(1)}>→</button>
          {headerExtra}
          <button type='button' class='vesper-image-viewer-close' title='Close' onClick={() => onOpenChange?.(false)}>×</button>
        </header>
        {effStatus && effStatus !== 'idle' ? (
          <div class={`vesper-image-viewer-task is-${effStatus}`}>
            <span class='vesper-image-viewer-task-dot' />
            <span class='vesper-image-viewer-task-text'>{effText || effStatus}</span>
            {typeof effProgress === 'number' ? <progress class='vesper-image-viewer-progress' max='100' value={effProgress} /> : null}
          </div>
        ) : null}
        <div class='vesper-image-viewer-main'>
          <div ref={stageRef} class={['vesper-image-viewer-stage', chk ? 'has-checker' : ''].filter(Boolean).join(' ')} onWheel={onWheel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerLeave={endDrag}>
            <img ref={shownImageRef} class='vesper-image-viewer-img' src={item.src} alt={item.alt || item.title || ''}
              style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})` }} onDoubleClick={() => zoom(scale > 1 ? 1 : 2)} />
            {showCompare && <CompareCurtain mode={cmp} position={divider} onPositionChange={setDivider} original={
              <div class='vesper-image-viewer-compare-original'>
                <img class='vesper-image-viewer-img' src={item.compare!.src} alt={item.compare?.alt || 'Original'}
                  style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})` }} />
              </div>
            } />}
            {drawLayer ? (
              <div
                class={['vesper-image-draw-layer', annotating ? 'is-active' : ''].filter(Boolean).join(' ')}
                onPointerDown={(e: any) => { if (annotating) e.stopPropagation(); }}
                onPointerMove={(e: any) => { if (annotating) e.stopPropagation(); }}
                onPointerUp={(e: any) => { if (annotating) e.stopPropagation(); }}
                onPointerLeave={(e: any) => { if (annotating) e.stopPropagation(); }}
              >
                {drawLayer(drawCtx)}
              </div>
            ) : annotate ? (
              <svg
                class={['vesper-image-annotation', annotating ? 'is-active' : ''].filter(Boolean).join(' ')}
                viewBox='0 0 100 100'
                preserveAspectRatio='none'
                aria-hidden='true'
                onPointerDown={(e: any) => { if (!annotating) return; e.stopPropagation(); annDown(e); }}
                onPointerMove={(e: any) => { if (!annotating) return; e.stopPropagation(); annMove(e); }}
                onPointerUp={(e: any) => { if (!annotating) return; e.stopPropagation(); annUp(); }}
                onPointerLeave={(e: any) => { if (!annotating) return; e.stopPropagation(); annUp(); }}
              >
                {ann.map((s) => <polyline key={s.id} points={annLine(s.points)} stroke={s.color} strokeWidth={s.width} strokeOpacity={s.tool === 'marker' ? 0.55 : 1} />)}
                {annDraft ? <polyline points={annLine(annDraft)} stroke={annColor} strokeWidth={annWidth} strokeOpacity={annTool === 'marker' ? 0.55 : 1} /> : null}
              </svg>
            ) : null}
            {effStatus === 'drawing-image' ? <div class='vesper-image-viewer-overlay is-drawing'><span>Drawing image...</span></div> : null}
            {effStatus === 'writing-prompt' && effStream ? <div class='vesper-image-viewer-stream'>{effStream}<span class='vesper-image-viewer-caret'>▍</span></div> : null}
          </div>
          {side ? <aside class='vesper-image-viewer-side'>{side}</aside> : item.meta ? <ImageMetaPanel item={item} className='vesper-image-viewer-meta' /> : null}
        </div>
        <footer class='vesper-image-viewer-footer'>
          <div class='vesper-image-viewer-tools'>
            <LightboxBar inline zoom={scale} onZoomOut={() => zoom(scale / 1.25)} onZoomIn={() => zoom(scale * 1.25)}
              onRealSize={() => zoom(1)} onFit={() => zoom(1)}
              onCopy={imageCopy.copy} copyDisabled={imageCopy.copying} copyStatus={imageCopy.status}
              compareMode={cmp} onCompareMode={canCompare ? setCompareMode : undefined}
              onTools={onTools} toolsActive={toolsActive} />
            <button type='button' class={chk ? 'is-active' : ''} title='Transparency checker' onClick={() => setChk(v => !v)}>checker</button>
          </div>
          {annotate && !drawLayer ? (
            <div class='vesper-image-annotate-bar'>
              <button type='button' class={annotating ? 'is-active' : ''} title='Annotate' onClick={() => setAnnotating(v => !v)}>annotate</button>
              {annotating ? (<>
                {(['pen', 'marker', 'eraser'] as AnnotationTool[]).map(tb => <button key={tb} type='button' class={annTool === tb ? 'is-active' : ''} title={tb} onClick={() => setAnnTool(tb)}>{tb}</button>)}
                <input class='vesper-image-annotate-color' type='color' value={annColor} title='Color' onInput={(e: any) => setAnnColor(e.currentTarget.value)} />
                <input class='vesper-image-annotate-range' type='range' min='1' max='20' value={annWidth} title='Width' onInput={(e: any) => setAnnWidth(Number(e.currentTarget.value))} />
                <button type='button' title='Undo annotation' disabled={!annPast.length} onClick={undoAnn}>undo</button>
                <button type='button' title='Clear annotations' disabled={!ann.length} onClick={clearAnn}>clear</button>
              </>) : null}
            </div>
          ) : null}
          {actions}
          {footer}
        </footer>
        <ImageFilmstrip items={list} index={safeIndex} onSelect={(i: number) => onIndexChange?.(i)} />
      </div>
    </div>
  );
}

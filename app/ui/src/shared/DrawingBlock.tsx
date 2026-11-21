// The drawing block: a freehand board (the shared Drawing) or the dot grid (a text whiteboard), the clipboard and mask
// helpers they share. Used by the scratchpad's blocks and by the pictures' editors in ai-chat.
import { useRef } from 'preact/hooks';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../i18n.ts';
import { visibleArea as areaOf } from '../../components/basics/board/board.ts';
import { gridPng, toPng } from '/ui/components/demo_uistudio/toolkits/export.ts';
import { pictureOf, toSvg, newId, imageEl, CROP, selectedPage, type Page } from '/ui/components/demo_uistudio/toolkits/model.ts';
import { crop, gridOf } from '/ui/components/demo_uistudio/toolkits/dotgrid.ts';
import { DotGrid, type DrawArea } from '/ui/components/demo_uistudio/toolkits/DotGrid.tsx';
import { Drawing } from './Drawing.tsx';

export type { DrawArea };

type Data = Record<string, any>;

/** A sketch's pages. Older blocks kept bare strokes (point lists [x, y, x, y…]):
 *  they become the first page, drawn with the pencil. */
function pagesOf(data: Data): Page[] | undefined {
  if (Array.isArray(data.pages)) return data.pages;
  const strokes: number[][] = data.strokes ?? [];
  if (!strokes.length) return undefined;
  const look = { color: 'currentColor', width: 3, opacity: 1, dash: false, glow: false, rotate: 0, flip: false };
  return [{ id: 'legacy-page-1', name: '1', els: strokes.map((s, i) => ({ ...look, id: `legacy-stroke-${i}`, kind: 'stroke' as const, brush: 'pencil' as const,
    points: s.flatMap((v, i) => (i % 2 ? [] : [{ x: v, y: s[i + 1] }])) })) }];
}

/** The drawing block has two kinds: a freehand board (UI Studio's, with its
 *  brushes, shapes, colors, pages and zoom), or Aurora's text whiteboard (the
 *  dot grid, in components/demo_uistudio/toolkits). */

/** A sketch as a PNG on the clipboard, the way the board's own export draws it:
 *  the crop frame's area if there is one, else the visible canvas area. */
const STAGE = 'svg.vesper-drawing-stage';

/** The board a click came from: the nearest ancestor that holds one. */
const stageOf = (from?: Element | null): SVGSVGElement | null => {
  for (let n = from ?? null; n; n = n.parentElement) {
    const stage = n.querySelector(STAGE);
    if (stage) return stage as SVGSVGElement;
  }
  return from ? null : document.querySelector(STAGE);
};

/** What the board shows right now, in drawing units: its pixel size seen
 *  through the pan and zoom the stage is drawn with. */
const visibleArea = (stage: SVGSVGElement) => {
  const rect = stage.getBoundingClientRect();
  const m = /translate\(\s*(-?[\d.e+-]+)[ ,]+(-?[\d.e+-]+)\s*\)\s*scale\(\s*([\d.e+-]+)/.exec(stage.querySelector('g[transform]')?.getAttribute('transform') ?? '');
  const [x, y, z] = m ? [Number(m[1]), Number(m[2]), Number(m[3]) || 1] : [0, 0, 1];
  return areaOf({ x, y, z }, rect.width, rect.height);
};

/** A PNG on the clipboard. The promise goes in right away, so the click's permission still counts while it renders. */
const copyPng = async (png: Promise<Blob>) => {
  const Item = (window as any).ClipboardItem;
  try {
    await navigator.clipboard.write([new Item({ 'image/png': png })]);
  } catch {
    try { await navigator.clipboard.write([new Item({ 'image/png': await png })]); } catch {}
  }
};

/** A drawing as a PNG on the clipboard. A dot grid: what is drawn, cropped. A sketch: the crop
 *  frame's area if there is one, else exactly what the board shows (its zoom, pan and size). */
export const copyDrawingPng = async (data: Data, from?: Element | null) => {
  if (data.mode === 'grid') {
    const rows = crop(gridOf(data));
    if (rows) await copyPng(gridPng(rows));
    return;
  }
  const stage = stageOf(from);
  const pages = pagesOf(data) ?? [];
  const page = selectedPage(pages, stage?.getAttribute('data-page-id'));
  const els = page?.els ?? [];
  if (!els.length) return;
  const picture = pictureOf(els);
  const hasCrop = els.some(e => e.kind === 'frame' && e.label === CROP);
  const area = hasCrop ? picture.area : stage ? visibleArea(stage) : undefined;
  await copyPng(toPng(toSvg(picture.els, '#ffffff', '#000000', area), 2));
};

export const drawingPagesFromImage = (src: string, w: number, h: number): any[] => [
  { id: newId(), name: '1', els: [imageEl(src, w, h)] },
];

export const drawingMaskDataUrl = async (data: any, area?: { x: number; y: number; w: number; h: number }): Promise<string> => {
  const els = (data.pages ?? []).flatMap((p: any) => p.els ?? []);
  if (!els.length) return '';

  // The board may contain the picture being edited as an image element.
  // The mask must contain only what the person drew over it.
  const image = els.find((e: any) => e.kind === 'image');
  const drawable = els.filter((e: any) => e.kind !== 'image');
  if (!drawable.length) return '';

  let a = area;
  if (!a && image) {
    a = {
      x: Math.round(image.a?.x ?? 0),
      y: Math.round(image.a?.y ?? 0),
      w: Math.round((image.b?.x ?? 0) - (image.a?.x ?? 0)),
      h: Math.round((image.b?.y ?? 0) - (image.a?.y ?? 0)),
    };
  }

  const maskEls = drawable.map((e: any) => ({ ...e, color: '#ffffff', opacity: 1, glow: false, dash: false }));
  const picture = pictureOf(maskEls);
  if (!a) a = picture.area;
  if (!a) {
    const stage = document.querySelector('svg.vesper-drawing-stage') as SVGSVGElement | null;
    if (stage) {
      const rect = stage.getBoundingClientRect();
      a = { x: 0, y: 0, w: Math.round(rect.width), h: Math.round(rect.height) };
    }
  }
  if (!a || a.w <= 0 || a.h <= 0) return '';

  // ComfyUI mask: white where it changes, black elsewhere.
  const result: any = await Promise.resolve(toPng(toSvg(picture.els, '#000000', '#ffffff', a), 1));
  if (typeof result === 'string') return result;
  return await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(result as Blob);
  });
};

/** Reusable two-mode selector: compact beside a scratchpad block's type SVG,
 *  full-sized when the drawing editor appears outside the scratchpad. */
export function DrawingModeSwitch({ data, onChange, compact = false }: { data: Data; onChange: (data: Data) => void; compact?: boolean }) {
  const mode = data.mode === 'grid' ? 'grid' : 'sketch';
  return (
    <ToggleGroup className={compact ? 'vesper-drawing-mode-switch is-compact' : 'vesper-drawing-mode-switch'}
      value={mode} onValueChange={(m: string | null) => m && m !== mode && onChange({ ...data, mode: m, cells: gridOf(data) })}>
      <ToggleGroupItem value="sketch" icon="pencil" title={t('scratchpad.drawing_sketch')}>
        {!compact && t('scratchpad.drawing_sketch')}
      </ToggleGroupItem>
      <ToggleGroupItem value="grid" icon="grid" title={t('scratchpad.drawing_grid')}>
        {!compact && t('scratchpad.drawing_grid')}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

export function DrawingBlock({ data, onChange, onDraw, showModeSwitch = true }: { data: Data; onChange: (data: Data) => void; onDraw?: (area: DrawArea) => void; showModeSwitch?: boolean }) {
  const mode = data.mode === 'grid' ? 'grid' : 'sketch';
  // Pending pen strokes may commit while switching modes; never write stale mode/data.
  const latestData = useRef(data);
  latestData.current = data;
  return (
    <Stack gap={1}>
      {showModeSwitch && <Row gap={1} wrap><DrawingModeSwitch data={data} onChange={onChange} /></Row>}
      {mode === 'grid' ? <DotGrid grid={gridOf(data)} onChange={cells => onChange({ ...data, cells })} onDraw={onDraw}
        meta={{ stamps: data.stamps, regions: data.regions, favorites: data.favorites }} onMeta={patch => onChange({ ...data, ...patch })} pages={pagesOf(data)} />
        : <Drawing compact initial={pagesOf(data)} onChange={pages => onChange({ ...latestData.current, pages })} />}
    </Stack>
  );
}

// Drawing mode (Aurora's Pizarrón): pages of vector elements, drawn as SVG.
// SVG instead of Aurora's 2D canvas: export is the same markup, page
// thumbnails are the same nodes, and the browser does the hit testing.
// Pure geometry and markup here (tested in drawing.test.ts); the view only
// routes the pointer. Visual phase: state lives in the view (undo included);
// saving it is the logic step (tables 0008_studio).
import { useEffect, useState } from 'preact/hooks';

export type Pt = { x: number; y: number };
export type Brush = 'pencil' | 'marker' | 'brush' | 'crayon' | 'calligraphy' | 'pen';
export type Shape = 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'rhombus' | 'heart' | 'spiral';
export interface Look { color: string; width: number; opacity: number; dash: boolean; glow: boolean }
interface Base extends Look { id: string; rotate: number; flip: boolean }
export type El =
  | (Base & { kind: 'stroke'; brush: Brush; points: Pt[] })
  | (Base & { kind: 'shape'; shape: Shape; a: Pt; b: Pt })
  | (Base & { kind: 'text'; at: Pt; text: string; size: number })
  | (Base & { kind: 'frame'; a: Pt; b: Pt; label: string })
  | (Base & { kind: 'image'; a: Pt; b: Pt; src: string });

export interface Page { id: string; name: string; els: El[] }

/** Tool groups, as in Aurora: [id, key, icon]. The bar shows one group. */
export const CATEGORIES = [
  { id: 'select', icon: 'pointer', tools: [['select', 'V', 'pointer'], ['lasso', 'Q', 'lasso'], ['hand', 'H', 'hand'], ['zoom', 'Z', 'zoomIn']] },
  { id: 'strokes', icon: 'pencil', tools: [['pencil', 'B', 'pencil'], ['marker', 'M', 'highlighter'], ['brush', 'P', 'brush'], ['crayon', 'K', 'crayon'], ['calligraphy', 'C', 'calligraphy'], ['pen', 'N', 'penNib']] },
  { id: 'shapes', icon: 'square', tools: [['line', 'L', 'line'], ['arrow', 'A', 'arrowDiagonal'], ['rect', 'R', 'square'], ['ellipse', 'O', 'circle'], ['triangle', 'Y', 'triangle'], ['polygon', 'G', 'hexagon'], ['star', 'S', 'star'], ['rhombus', 'D', 'rhombus'], ['heart', 'F', 'heart'], ['spiral', 'J', 'spiral']] },
  { id: 'text', icon: 'type', tools: [['text', 'T', 'type']] },
  { id: 'edit', icon: 'eraser', tools: [['eraser', 'E', 'eraser'], ['eyedropper', 'I', 'pipette'], ['smooth', 'U', 'wave'], ['rotate', 'W', 'rotate-right'], ['flip', 'X', 'flip-h'], ['crop', '#', 'frame']] },
] as const;
export type ToolId = (typeof CATEGORIES)[number]['tools'][number][0];
export const TOOLS = CATEGORIES.flatMap(c => c.tools.map(([id, key, icon]) => ({ id: id as ToolId, key, icon, category: c.id })));
export const BRUSHES: readonly string[] = ['pencil', 'marker', 'brush', 'crayon', 'calligraphy', 'pen'];
export const SHAPES: readonly string[] = ['line', 'arrow', 'rect', 'ellipse', 'triangle', 'polygon', 'star', 'rhombus', 'heart', 'spiral'];

export const INKS = ['currentColor', '#e5484d', '#f5a524', '#46a758', '#3e9bff', '#8e4ec6', '#ff7ac6'];
/** Stable SVG paint servers: colors survive saving, undo and PNG/SVG exports.
 *  Do not accept arbitrary URL paint references from a color input. */
export const GRADIENT_INKS = [
  { id: 'sunset', value: 'url(#vd-gradient-sunset)', from: '#ff5b83', to: '#ffc857' },
  { id: 'ocean', value: 'url(#vd-gradient-ocean)', from: '#259bff', to: '#60f1d9' },
  { id: 'violet', value: 'url(#vd-gradient-violet)', from: '#b34df4', to: '#ff70b8' },
] as const;
export const gradientInk = (color: string) => GRADIENT_INKS.find(g => g.value === color);
export const SNAP = 20;
export const HISTORY = 300;
export { LIMITS as ZOOM, zoomAround } from '../../basics/board/board.ts';

const r1 = (n: number) => Math.round(n * 10) / 10;
export const newId = () => Math.random().toString(36).slice(2, 10);
export const newPage = (n: number): Page => ({ id: newId(), name: `${n}`, els: [] });
export const snapPt = (p: Pt, on: boolean): Pt => (on ? { x: Math.round(p.x / SNAP) * SNAP, y: Math.round(p.y / SNAP) * SNAP } : p);

// --- geometry ---------------------------------------------------------------

export function polyD(p: Pt[], close = false): string {
  if (!p.length) return '';
  return p.map((q, i) => `${i ? 'L' : 'M'} ${r1(q.x)} ${r1(q.y)}`).join(' ') + (close ? ' Z' : '');
}

/** A freehand line through the midpoints (Aurora's smoothSvg). */
export function smoothD(p: Pt[]): string {
  if (p.length < 3) return p.length === 1 ? `M ${r1(p[0].x)} ${r1(p[0].y)} l 0.1 0` : polyD(p);
  let d = `M ${r1(p[0].x)} ${r1(p[0].y)}`;
  for (let i = 1; i < p.length - 1; i++) d += ` Q ${r1(p[i].x)} ${r1(p[i].y)} ${r1((p[i].x + p[i + 1].x) / 2)} ${r1((p[i].y + p[i + 1].y) / 2)}`;
  return `${d} L ${r1(p[p.length - 1].x)} ${r1(p[p.length - 1].y)}`;
}

/** A broad nib held at 45°: the outline of the stroke it leaves. */
export function calligraphyD(p: Pt[], nib: number): string {
  const n = { x: (nib / 2) * Math.SQRT1_2, y: -(nib / 2) * Math.SQRT1_2 };
  return polyD([...p.map(q => ({ x: q.x + n.x, y: q.y + n.y })), ...p.map(q => ({ x: q.x - n.x, y: q.y - n.y })).reverse()], true);
}

const box = (a: Pt, b: Pt) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });

/** Points in any coordinates, stretched to fill the box a → b. */
function fit(pts: Pt[], a: Pt, b: Pt): Pt[] {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const sx = Math.max(...xs) - x0 || 1, sy = Math.max(...ys) - y0 || 1;
  const B = box(a, b);
  return pts.map(p => ({ x: B.x + ((p.x - x0) / sx) * B.w, y: B.y + ((p.y - y0) / sy) * B.h }));
}

const ring = (n: number, r: (i: number) => number = () => 1) =>
  Array.from({ length: n }, (_, i) => { const t = -Math.PI / 2 + (i / n) * Math.PI * 2; return { x: Math.cos(t) * r(i), y: Math.sin(t) * r(i) }; });

export function shapeD(shape: Shape, a: Pt, b: Pt): string {
  switch (shape) {
    case 'line': return polyD([a, b]);
    case 'arrow': {
      const t = Math.atan2(b.y - a.y, b.x - a.x);
      const head = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
      const wing = (s: number) => ({ x: b.x - head * Math.cos(t + s), y: b.y - head * Math.sin(t + s) });
      return `${polyD([a, b])} ${polyD([wing(-0.45), b, wing(0.45)])}`;
    }
    case 'rect': return polyD(fit([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], a, b), true);
    case 'ellipse': return polyD(fit(ring(64), a, b), true);
    case 'triangle': return polyD(fit([{ x: 0, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }], a, b), true);
    case 'polygon': return polyD(fit(ring(6), a, b), true);
    case 'star': return polyD(fit(ring(10, i => (i % 2 ? 0.45 : 1)), a, b), true);
    case 'rhombus': return polyD(fit([{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }], a, b), true);
    case 'heart': return polyD(fit(Array.from({ length: 64 }, (_, i) => {
      const t = (i / 64) * Math.PI * 2;
      return { x: 16 * Math.sin(t) ** 3, y: -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) };
    }), a, b), true);
    case 'spiral': return smoothD(fit(Array.from({ length: 120 }, (_, i) => {
      const t = (i / 119) * Math.PI * 6;
      return { x: Math.cos(t) * t, y: Math.sin(t) * t };
    }), a, b));
  }
}

function rawBox(el: El): { x: number; y: number; w: number; h: number } {
  if (el.kind === 'stroke') {
    const xs = el.points.map(p => p.x), ys = el.points.map(p => p.y), r = el.width;
    return { x: Math.min(...xs) - r, y: Math.min(...ys) - r, w: Math.max(...xs) - Math.min(...xs) + 2 * r, h: Math.max(...ys) - Math.min(...ys) + 2 * r };
  }
  if (el.kind === 'text') {
    const lines = el.text.split('\n');
    return { x: el.at.x, y: el.at.y, w: Math.max(...lines.map(l => l.length), 1) * el.size * 0.58, h: lines.length * el.size * 1.15 };
  }
  return box(el.a, el.b);
}

/** The element's area, as drawn: turned around its centre when it is rotated. */
export function bbox(el: El): { x: number; y: number; w: number; h: number } {
  const b = rawBox(el);
  const deg = ((el.rotate % 360) + 360) % 360;
  if (!deg) return b;
  const rad = (deg * Math.PI) / 180, cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
  const w = b.w * cos + b.h * sin, h = b.w * sin + b.h * cos;
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}

export function bboxAll(els: El[]) {
  if (!els.length) return null;
  const b = els.map(bbox);
  const x = Math.min(...b.map(q => q.x)), y = Math.min(...b.map(q => q.y));
  return { x, y, w: Math.max(...b.map(q => q.x + q.w)) - x, h: Math.max(...b.map(q => q.y + q.h)) - y };
}

export const center = (el: El): Pt => { const b = bbox(el); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };

export function translate(el: El, dx: number, dy: number): El {
  const m = (p: Pt) => ({ x: p.x + dx, y: p.y + dy });
  if (el.kind === 'stroke') return { ...el, points: el.points.map(m) };
  if (el.kind === 'text') return { ...el, at: m(el.at) };
  return { ...el, a: m(el.a), b: m(el.b) };
}

/** Chaikin's corner cutting: each pass rounds the line a little. */
export function chaikin(p: Pt[]): Pt[] {
  if (p.length < 3) return p;
  const out = [p[0]];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i], b = p[i + 1];
    out.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y }, { x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
  }
  out.push(p[p.length - 1]);
  return out;
}

/** Ramer–Douglas–Peucker: drop the points closer than eps to the line. */
export function rdp(p: Pt[], eps: number): Pt[] {
  if (p.length < 3) return p;
  const a = p[0], b = p[p.length - 1];
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  let far = 0, at = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const t = l2 ? Math.max(0, Math.min(1, ((p[i].x - a.x) * dx + (p[i].y - a.y) * dy) / l2)) : 0;
    const d = Math.hypot(p[i].x - (a.x + t * dx), p[i].y - (a.y + t * dy));
    if (d > far) { far = d; at = i; }
  }
  if (far <= eps) return [a, b];
  return [...rdp(p.slice(0, at + 1), eps).slice(0, -1), ...rdp(p.slice(at), eps)];
}

export function inPolygon(q: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > q.y) !== (b.y > q.y) && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// --- markup: one description, drawn by the view and serialized for export ---

export const DEFS = GRADIENT_INKS.map(g => `<linearGradient id="vd-gradient-${g.id}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${g.from}"/><stop offset="100%" stop-color="${g.to}"/></linearGradient>`).join('')
  + '<filter id="vd-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>'
  + '<filter id="vd-soft"><feGaussianBlur stdDeviation="0.9"/></filter>'
  + '<filter id="vd-crayon"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="4"/></filter>';

export interface Node { tag: 'path' | 'text' | 'image'; attrs: Record<string, string | number>; lines?: string[]; lineHeight?: number }

export function nodes(el: El): Node[] {
  const c = center(el);
  const transform = [el.rotate && `rotate(${el.rotate} ${r1(c.x)} ${r1(c.y)})`, el.flip && `translate(${r1(2 * c.x)} 0) scale(-1 1)`].filter(Boolean).join(' ');
  const common: Node['attrs'] = { opacity: el.opacity };
  if (transform) common.transform = transform;
  const line = (d: string, width: number, extra: Node['attrs'] = {}): Node => ({
    tag: 'path',
    attrs: { ...common, d, fill: 'none', stroke: el.color, 'stroke-width': r1(width), 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      ...(el.dash ? { 'stroke-dasharray': `${r1(width * 2)} ${r1(width * 1.6)}` } : {}), ...(el.glow ? { filter: 'url(#vd-glow)' } : {}), ...extra },
  });
  if (el.kind === 'stroke') {
    const soft = el.glow ? {} : el.brush === 'brush' ? { filter: 'url(#vd-soft)' } : el.brush === 'crayon' ? { filter: 'url(#vd-crayon)' } : {};
    switch (el.brush) {
      case 'marker': return [line(smoothD(el.points), el.width * 2.5, { opacity: r1(el.opacity * 0.45 * 100) / 100, 'stroke-linecap': 'square' })];
      case 'brush': return [line(smoothD(el.points), el.width * 1.8, soft)];
      case 'crayon': return [line(smoothD(el.points), el.width, soft)];
      case 'calligraphy': return [line(calligraphyD(el.points, el.width * 2.5), 0.6, { fill: el.color })];
      case 'pen': return [line(polyD(el.points), el.width)];
      default: return [line(smoothD(el.points), el.width)];
    }
  }
  if (el.kind === 'shape') return [line(shapeD(el.shape, el.a, el.b), el.width)];
  if (el.kind === 'image') {
    const b = box(el.a, el.b);
    return [{ tag: 'image', attrs: { ...common, href: el.src, x: r1(b.x), y: r1(b.y), width: r1(b.w), height: r1(b.h), preserveAspectRatio: 'none' } }];
  }
  if (el.kind === 'frame') {
    const b = box(el.a, el.b);
    return [
      { tag: 'path', attrs: { d: shapeD('rect', el.a, el.b), fill: 'none', stroke: el.color, 'stroke-width': 1.5, 'stroke-dasharray': '8 6' } },
      { tag: 'text', attrs: { x: r1(b.x), y: r1(b.y - 8), fill: el.color, 'font-size': 14, 'font-family': 'system-ui, sans-serif' }, lines: [`${el.label} · ${b.w}×${b.h}`], lineHeight: 14 },
    ];
  }
  return [{ tag: 'text', attrs: { ...common, x: r1(el.at.x), y: r1(el.at.y + el.size), fill: el.color, 'font-size': el.size, 'font-family': 'system-ui, sans-serif', ...(el.glow ? { filter: 'url(#vd-glow)' } : {}) },
    lines: el.text.split('\n'), lineHeight: r1(el.size * 1.15) }];
}

const esc = (s: string | number) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function nodeSvg(n: Node): string {
  const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  if (!n.lines) return `<${n.tag}${attrs}/>`;
  return `<text${attrs}>${n.lines.map((l, i) => `<tspan x="${n.attrs.x}" dy="${i ? n.lineHeight : 0}">${esc(l)}</tspan>`).join('')}</text>`;
}

/** A standalone SVG file of a page. `ink` replaces currentColor. `area`: the
 *  part kept, edge to edge (a crop); without it, everything with a margin. */
export function toSvg(els: El[], paper: string, ink: string, area?: { x: number; y: number; w: number; h: number }): string {
  const b = area ?? bboxAll(els) ?? { x: 0, y: 0, w: 100, h: 100 };
  const pad = area ? 0 : 20, x = r1(b.x - pad), y = r1(b.y - pad), w = r1(b.w + pad * 2), h = r1(b.h + pad * 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}" color="${esc(ink)}">`
    + `<defs>${DEFS}</defs><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(paper)}"/>`
    + els.flatMap(nodes).map(nodeSvg).join('') + '</svg>';
}

/** "Drawing → component": the page as a TSX component, strokes simplified
 *  (RDP), ink as currentColor so it takes the text color around it. */
export function toComponent(els: El[], name = 'Drawing'): string {
  const lean = els.filter(e => e.kind !== 'frame' && e.kind !== 'image').map(e => (e.kind === 'stroke' ? { ...e, points: rdp(e.points, 1.5) } : e));
  const b = bboxAll(lean) ?? { x: 0, y: 0, w: 100, h: 100 };
  const all = lean.flatMap(nodes);
  const jsx = (n: Node) => {
    const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    if (!n.lines) return `      <${n.tag}${attrs} />`;
    return `      <text${attrs}>${n.lines.map((l, i) => `<tspan x="${n.attrs.x}" dy="${i ? n.lineHeight : 0}">{${JSON.stringify(l)}}</tspan>`).join('')}</text>`;
  };
  const defs = all.some(n => n.attrs.filter || Object.values(n.attrs).some(v => typeof v === 'string' && v.startsWith('url(#vd-gradient-'))) ? `      <defs dangerouslySetInnerHTML={{ __html: ${JSON.stringify(DEFS)} }} />\n` : '';
  return `// Drawn in vesper's UI Studio. The ink is currentColor: it takes the text color around it.
export function ${name}({ size = 128 }: { size?: number }) {
  return (
    <svg viewBox="${r1(b.x)} ${r1(b.y)} ${r1(b.w)} ${r1(b.h)}" width={size} height={size} aria-hidden="true">
${defs}${all.map(jsx).join('\n')}
    </svg>
  );
}
`;
}

/** A picture as an element, at its own size, its corner at `at`. */
export const imageEl = (src: string, w: number, h: number, at: Pt = { x: 0, y: 0 }): El => ({
  id: newId(), color: 'currentColor', width: 4, opacity: 1, dash: false, glow: false, rotate: 0, flip: false,
  kind: 'image', src, a: at, b: { x: at.x + w, y: at.y + h },
});

/** The label of the frame the crop tool draws (one per page). */
export const CROP = 'crop';

/** What a picture made of a page keeps: the crop's area, else the first
 *  frame's (the frame itself is not drawn), else everything, edge to edge. */
export function pictureOf(els: El[]): { els: El[]; area?: { x: number; y: number; w: number; h: number } } {
  const frame = els.find(e => e.kind === 'frame' && e.label === CROP) ?? els.find(e => e.kind === 'frame');
  if (frame) return { els: els.filter(e => e !== frame), area: bbox(frame) };
  return { els, area: bboxAll(els) ?? undefined };
}

/** The marks drawn on a picture, told in words for a model that only sees
 *  pixels: texts, arrows, areas and freehand marks, in the picture's own
 *  pixels (its top-left corner is 0,0). None when nothing is drawn. */
export function describe(els: El[], area: { x: number; y: number }): string[] {
  const at = (p: Pt) => `(${Math.round(p.x - area.x)}, ${Math.round(p.y - area.y)})`;
  const span = (e: El) => { const b = bbox(e); return `${at({ x: b.x, y: b.y })}–${at({ x: b.x + b.w, y: b.y + b.h })}`; };
  // Several pictures on one board (a collage): where each one is.
  const pictures = els.filter(e => e.kind === 'image');
  const where = pictures.length > 1 ? pictures.map((e, i) => `picture ${i + 1} over ${span(e)}`) : [];
  return [...where, ...els.flatMap(e => {
    if (e.kind === 'text') return [`text "${e.text.replace(/\s+/g, ' ')}" at ${at(e.at)}`];
    if (e.kind === 'shape' && (e.shape === 'arrow' || e.shape === 'line')) return [`${e.shape} from ${at(e.a)} to ${at(e.b)}`];
    if (e.kind === 'shape') return [`${e.shape} around ${span(e)}`];
    if (e.kind === 'stroke') return [`freehand mark over ${span(e)}`];
    return [];
  })];
}

/** Pictures side by side in rows no wider than `width` (a collage): where
 *  each one's top-left corner goes. */
export function collage(sizes: { w: number; h: number }[], width = 2048, gap = 16): Pt[] {
  const out: Pt[] = [];
  let x = 0, y = 0, row = 0;
  for (const s of sizes) {
    if (x > 0 && x + s.w > width) { x = 0; y += row + gap; row = 0; }
    out.push({ x, y });
    x += s.w + gap;
    row = Math.max(row, s.h);
  }
  return out;
}

// --- state ------------------------------------------------------------------

/** Page data can be reloaded by another client without resetting local undo on every save. */
export const samePages = (a: Page[], b: Page[]) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Add only to the requested page; a pending pen must never land on another page. */
export const appendToPage = (pages: Page[], pageId: string, el: El): Page[] | null =>
  pages.some(p => p.id === pageId) ? pages.map(p => p.id === pageId ? { ...p, els: [...p.els, el] } : p) : null;

/** Copying a drawing image must use its visible page, never flatten all pages. */
export const selectedPage = (pages: Page[], pageId?: string | null): Page | undefined =>
  pages.find(p => p.id === pageId) ?? pages[0];

/** A drawing's state. `initial` also receives authoritative remote changes;
 *  `onPages` hears committed changes, never a drag half-way. */
export function useDrawing(initial?: Page[], onPages?: (pages: Page[]) => void, gridOn = true) {
  const [pages, setPages] = useState<Page[]>(() => (initial?.length ? initial : [newPage(1)]));
  const save = (next: Page[]) => { setPages(next); onPages?.(next); };
  const [cur, setCur] = useState(0);
  const [past, setPast] = useState<Page[][]>([]);
  const [future, setFuture] = useState<Page[][]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [tool, setTool] = useState<ToolId>('pencil');
  const [look, setLook] = useState<Look>({ color: 'currentColor', width: 4, opacity: 1, dash: false, glow: false });
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const [grid, setGrid] = useState(gridOn);
  const [snapOn, setSnapOn] = useState(false);
  const at = Math.min(cur, pages.length - 1);
  const page = pages[at];

  useEffect(() => {
    if (!initial || samePages(pages, initial)) return;
    const next = initial.length ? initial : [newPage(1)];
    if (samePages(pages, next)) return;
    const currentId = page.id;
    setPages(next);
    setCur(Math.max(0, next.findIndex(p => p.id === currentId)));
    setSelected([]);
    setPast([]);
    setFuture([]);
  }, [initial]);

  /** A change the person can undo. `from` = the pages before a drag. */
  const commit = (next: Page[], from: Page[] = pages) => {
    setPast(p => [...p.slice(-HISTORY + 1), from]);
    setFuture([]);
    save(next);
  };
  const withEls = (ps: Page[], els: El[]) => ps.map((p, i) => (i === at ? { ...p, els } : p));
  const setEls = (els: El[], from?: Page[]) => commit(withEls(pages, els), from);
  const go = (i: number) => { if (i >= 0 && i < pages.length) { setCur(i); setSelected([]); } };

  return {
    pages, cur: at, page, selected, tool, look, view, grid, snapOn,
    setTool, setView, setSelected,
    setLook: (patch: Partial<Look>) => setLook(l => ({ ...l, ...patch })),
    toggleGrid: () => setGrid(g => !g),
    toggleSnap: () => setSnapOn(s => !s),
    /** While dragging: no history step per pointer move. */
    preview: (els: El[]) => setPages(ps => withEls(ps, els)),
    setEls,
    add: (el: El) => setEls([...page.els, el]),
    /** Finish a pending pen line on its original page even after switching pages. */
    addToPage: (pageId: string, el: El) => {
      const next = appendToPage(pages, pageId, el);
      if (next) commit(next);
    },
    /** Preserve the unfinished pen when an editor unmounts, without setting unmounted state. */
    persistPending: (pageId: string, el: El) => {
      const next = appendToPage(pages, pageId, el);
      if (next) onPages?.(next);
    },
    /** Change elements by id: the change applies to a copy. */
    change: (ids: string[], fn: (el: El) => El) => setEls(page.els.map(e => (ids.includes(e.id) ? fn(e) : e))),
    remove: (ids: string[]) => { setEls(page.els.filter(e => !ids.includes(e.id))); setSelected([]); },
    duplicate: (ids: string[]) => {
      const copies = page.els.filter(e => ids.includes(e.id)).map(e => ({ ...translate(e, 16, 16), id: newId() }));
      setEls([...page.els, ...copies]);
      setSelected(copies.map(c => c.id));
    },
    go,
    addPage: () => { commit([...pages, newPage(pages.length + 1)]); setCur(pages.length); setSelected([]); },
    duplicatePage: (i: number) => {
      const copy = { ...pages[i], id: newId(), name: `${pages[i].name} ′`, els: pages[i].els.map(e => ({ ...e, id: newId() })) };
      commit([...pages.slice(0, i + 1), copy, ...pages.slice(i + 1)]);
      setCur(i + 1);
    },
    deletePage: (i: number) => {
      commit(pages.length === 1 ? [{ ...pages[0], els: [] }] : pages.filter((_, j) => j !== i));
      if (at >= i && at > 0) setCur(at - 1);
      setSelected([]);
    },
    movePage: (i: number, d: number) => {
      const j = i + d;
      if (j < 0 || j >= pages.length) return;
      const next = [...pages];
      [next[i], next[j]] = [next[j], next[i]];
      commit(next);
      if (at === i) setCur(j); else if (at === j) setCur(i);
    },
    load: (next: Page[]) => { commit(next); setCur(0); setSelected([]); },
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo: () => { if (!past.length) return; setFuture(f => [pages, ...f]); save(past[past.length - 1]); setPast(p => p.slice(0, -1)); setSelected([]); },
    redo: () => { if (!future.length) return; setPast(p => [...p, pages]); save(future[0]); setFuture(f => f.slice(1)); setSelected([]); },
  };
}

export type DrawingState = ReturnType<typeof useDrawing>;

/** Voice + pointer: a phrase heard while drawing goes with the strokes made
 *  since the phrase before it (and a moment after it: the hand lags the voice). */
export const SPEECH_GRACE_MS = 1500;
export function pairSpeech(phrases: { text: string; at: number }[], born: Map<string, number>, since = 0): { text: string; ids: string[] }[] {
  let from = since;
  return phrases.map(p => {
    const ids = [...born].filter(([, at]) => at > from && at <= p.at + SPEECH_GRACE_MS).map(([id]) => id);
    from = p.at + SPEECH_GRACE_MS;
    return { text: p.text, ids };
  });
}

// Constructor: compose an interface by placing vesper's basics on a canvas,
// next to real screen frames. Visual phase: the design lives in the view
// (local state with undo); saving it is the logic step. Pure helpers here
// (align, distribute, order, snap, code) are tested in constructor.test.ts.
import { useState } from 'preact/hooks';

export type BlockKind = 'frame' | 'block';

export interface Block {
  id: string;
  kind: BlockKind;
  /** A basic's name (`button`, `card`...) or `frame`. */
  type: string;
  x: number;
  y: number;
  /** Undefined = the basic's own size ("auto size"). */
  w?: number;
  h?: number;
  props: Record<string, string | number | boolean>;
}

export interface Field { key: string; kind: 'text' | 'number' | 'bool' | 'select'; options?: string[] }

/** The basics the Constructor draws with editable props. Every other basic
 *  is still on the palette ("all") and is drawn by name until it gets here. */
export const CURATED: Record<string, { props: Block['props']; fields: Field[] }> = {
  button: { props: { text: 'Button', icon: '', variant: 'default', size: 'default', disabled: false },
    fields: [{ key: 'text', kind: 'text' }, { key: 'icon', kind: 'text' }, { key: 'variant', kind: 'select', options: ['default', 'primary', 'ghost', 'destructive'] },
      { key: 'size', kind: 'select', options: ['default', 'sm'] }, { key: 'disabled', kind: 'bool' }] },
  badge: { props: { text: 'Badge', variant: 'default' }, fields: [{ key: 'text', kind: 'text' }, { key: 'variant', kind: 'select', options: ['default', 'secondary', 'outline', 'destructive'] }] },
  input: { props: { placeholder: 'Type here…', type: 'text', value: '' },
    fields: [{ key: 'placeholder', kind: 'text' }, { key: 'value', kind: 'text' }, { key: 'type', kind: 'select', options: ['text', 'number', 'url', 'email', 'password'] }] },
  card: { props: { title: 'Card title', content: 'What this card is about.' }, fields: [{ key: 'title', kind: 'text' }, { key: 'content', kind: 'text' }] },
  typography: { props: { text: 'Some text', tone: 'normal' }, fields: [{ key: 'text', kind: 'text' }, { key: 'tone', kind: 'select', options: ['normal', 'muted', 'large'] }] },
  alert: { props: { text: 'Heads up.', tone: 'info' }, fields: [{ key: 'text', kind: 'text' }, { key: 'tone', kind: 'select', options: ['info', 'ok', 'warn', 'err'] }] },
  checkbox: { props: { label: 'Remember me', checked: true }, fields: [{ key: 'label', kind: 'text' }, { key: 'checked', kind: 'bool' }] },
  switch: { props: { label: 'Night mode', checked: false }, fields: [{ key: 'label', kind: 'text' }, { key: 'checked', kind: 'bool' }] },
  progress: { props: { value: 60 }, fields: [{ key: 'value', kind: 'number' }] },
  layout: { props: { direction: 'column', gap: 2, items: 3 },
    fields: [{ key: 'direction', kind: 'select', options: ['column', 'row'] }, { key: 'gap', kind: 'number' }, { key: 'items', kind: 'number' }] },
};

export const FRAMES = [
  { id: 'fullhd', w: 1920, h: 1080 },
  { id: 'laptop', w: 1366, h: 768 },
  { id: 'desktop', w: 1440, h: 900 },
  { id: 'tablet', w: 768, h: 1024 },
  { id: 'phone', w: 375, h: 812 },
] as const;

export const GRID = 8;
export const SNAP_DIST = 10;
export const ZOOM = { min: 0.25, max: 3, step: 1.2 };

let seq = 0;
export const newId = () => `b${Date.now().toString(36)}${(seq++).toString(36)}`;

export function newBlock(type: string, x: number, y: number): Block {
  if (type === 'frame') return { id: newId(), kind: 'frame', type, x, y, w: 375, h: 812, props: { label: 'Phone' } };
  return { id: newId(), kind: 'block', type, x, y, props: { ...(CURATED[type]?.props ?? {}) } };
}

export interface Box { x: number; y: number; w: number; h: number }
export type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

/** Line the selected boxes up on the edge (or center) of the whole selection. */
export function align(boxes: Record<string, Box>, ids: string[], edge: AlignEdge): Record<string, { x: number; y: number }> {
  const sel = ids.map(id => ({ id, ...boxes[id] }));
  const left = Math.min(...sel.map(b => b.x));
  const right = Math.max(...sel.map(b => b.x + b.w));
  const top = Math.min(...sel.map(b => b.y));
  const bottom = Math.max(...sel.map(b => b.y + b.h));
  const out: Record<string, { x: number; y: number }> = {};
  for (const b of sel) {
    const at = { x: b.x, y: b.y };
    if (edge === 'left') at.x = left;
    if (edge === 'right') at.x = right - b.w;
    if (edge === 'hcenter') at.x = Math.round((left + right) / 2 - b.w / 2);
    if (edge === 'top') at.y = top;
    if (edge === 'bottom') at.y = bottom - b.h;
    if (edge === 'vcenter') at.y = Math.round((top + bottom) / 2 - b.h / 2);
    out[b.id] = at;
  }
  return out;
}

/** Even gaps between three or more boxes, the outer two staying put. */
export function distribute(boxes: Record<string, Box>, ids: string[], axis: 'h' | 'v'): Record<string, { x: number; y: number }> {
  const pos = axis === 'h' ? 'x' : 'y';
  const size = axis === 'h' ? 'w' : 'h';
  const sel = ids.map(id => ({ id, ...boxes[id] })).sort((a, b) => a[pos] - b[pos]);
  const out: Record<string, { x: number; y: number }> = {};
  if (sel.length < 3) return out;
  const start = sel[0][pos];
  const end = sel[sel.length - 1][pos] + sel[sel.length - 1][size];
  const used = sel.reduce((sum, b) => sum + b[size], 0);
  const gap = (end - start - used) / (sel.length - 1);
  let cursor = start;
  for (const b of sel) {
    out[b.id] = { x: b.x, y: b.y, [pos]: Math.round(cursor) } as { x: number; y: number };
    cursor += b[size] + gap;
  }
  return out;
}

export type Order = 'front' | 'forward' | 'backward' | 'back';

/** Moves the ids in the drawing order (last drawn = on top). */
export function reorder(blocks: Block[], ids: string[], order: Order): Block[] {
  const picked = new Set(ids);
  const moving = blocks.filter(b => picked.has(b.id));
  const rest = blocks.filter(b => !picked.has(b.id));
  if (order === 'front') return [...rest, ...moving];
  if (order === 'back') return [...moving, ...rest];
  const list = [...blocks];
  const step = order === 'forward' ? 1 : -1;
  const indexes = list.map((b, i) => (picked.has(b.id) ? i : -1)).filter(i => i >= 0);
  for (const i of step > 0 ? indexes.reverse() : indexes) {
    const j = i + step;
    if (j < 0 || j >= list.length || picked.has(list[j].id)) continue;
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** A dragged point sticks to the grid, and to a frame's edge when close. */
export function snap(x: number, y: number, frames: Box[]): { x: number; y: number } {
  let sx = Math.round(x / GRID) * GRID;
  let sy = Math.round(y / GRID) * GRID;
  for (const f of frames) {
    for (const edge of [f.x, f.x + f.w]) if (Math.abs(x - edge) <= SNAP_DIST) sx = edge;
    for (const edge of [f.y, f.y + f.h]) if (Math.abs(y - edge) <= SNAP_DIST) sy = edge;
  }
  return { x: sx, y: sy };
}

const pascal = (s: string) => s.split(/[-_]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('');

/** The component a block is exported as: the real export of its basic
 *  (Typography has one per tone, Layout one per direction). */
function tagOf(b: Block): string {
  if (b.type === 'typography') return { large: 'TypographyLarge', muted: 'TypographyMuted' }[String(b.props.tone)] ?? 'TypographyP';
  if (b.type === 'layout') return b.props.direction === 'row' ? 'Row' : 'Stack';
  return pascal(b.type);
}
const DRAWN_BY_TAG = new Set(['tone', 'direction', 'items']);

/** The design as TSX made of basics, positioned absolutely (frames are a
 *  reference, not part of what is exported). */
export function toCode(blocks: Block[]): string {
  const used = blocks.filter(b => b.kind === 'block');
  const attrs = (b: Block) => Object.entries(b.props)
    .filter(([k, v]) => !['text', 'label', 'content', 'title'].includes(k) && !(DRAWN_BY_TAG.has(k) && (b.type === 'typography' || b.type === 'layout')) && v !== '' && v !== false)
    .map(([k, v]) => (v === true ? ` ${k}` : typeof v === 'number' ? ` ${k}={${v}}` : ` ${k}="${String(v).replace(/"/g, '&quot;')}"`)).join('');
  const body = used.map(b => {
    const style = `style={{ position: 'absolute', left: ${b.x}, top: ${b.y}${b.w ? `, width: ${b.w}` : ''}${b.h ? `, height: ${b.h}` : ''} }}`;
    const inner = String(b.props.text ?? b.props.label ?? b.props.title ?? '');
    const tag = tagOf(b);
    return inner ? `      <${tag}${attrs(b)} ${style}>${inner}</${tag}>` : `      <${tag}${attrs(b)} ${style} />`;
  }).join('\n');
  return `export function View() {\n  return (\n    <div style={{ position: 'relative' }}>\n${body}\n    </div>\n  );\n}\n`;
}

/** A small starting design: a phone frame with a sign-in form. */
export function sample(): Block[] {
  const at = (type: string, x: number, y: number, props: Block['props'] = {}, w?: number): Block => ({ ...newBlock(type, x, y), ...(w ? { w } : {}), props: { ...newBlock(type, x, y).props, ...props } });
  return [
    { ...newBlock('frame', 40, 40), props: { label: 'Phone' } },
    at('typography', 72, 96, { text: 'Welcome back', tone: 'large' }),
    at('typography', 72, 132, { text: 'Sign in to continue.', tone: 'muted' }),
    at('input', 72, 180, { placeholder: 'Email', type: 'email' }, 311),
    at('input', 72, 228, { placeholder: 'Password', type: 'password' }, 311),
    at('checkbox', 72, 280, { label: 'Remember me', checked: true }),
    at('button', 72, 324, { text: 'Sign in', variant: 'primary' }, 311),
    at('badge', 72, 380, { text: 'Beta', variant: 'outline' }),
  ];
}

// ---- state (the view's; the DB when the logic lands) ----------------------

const HISTORY = 100;

export function useConstructor() {
  const [blocks, setBlocks] = useState<Block[]>(sample);
  const [past, setPast] = useState<Block[][]>([]);
  const [future, setFuture] = useState<Block[][]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [zoom, setZoom] = useState(0.75);
  const [snapOn, setSnapOn] = useState(true);

  /** A change the person can undo. `from` = the state before a drag. */
  const commit = (next: Block[], from: Block[] = blocks) => {
    setPast(p => [...p.slice(-HISTORY + 1), from]);
    setFuture([]);
    setBlocks(next);
  };
  const patch = (changes: Record<string, Partial<Block>>, from?: Block[]) =>
    commit(blocks.map(b => (changes[b.id] ? { ...b, ...changes[b.id] } : b)), from);

  return {
    blocks, selected, zoom, snapOn,
    setZoom: (z: number) => setZoom(Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(z * 100) / 100))),
    toggleSnap: () => setSnapOn(s => !s),
    select: (id: string | null, add = false) =>
      setSelected(sel => (id === null ? [] : add ? (sel.includes(id) ? sel.filter(s => s !== id) : [...sel, id]) : [id])),
    /** While dragging: no history step per pointer move. */
    preview: (changes: Record<string, Partial<Block>>) => setBlocks(bs => bs.map(b => (changes[b.id] ? { ...b, ...changes[b.id] } : b))),
    patch,
    setProp: (id: string, key: string, value: Block['props'][string]) =>
      commit(blocks.map(b => (b.id === id ? { ...b, props: { ...b.props, [key]: value } } : b))),
    add: (block: Block) => { commit([...blocks, block]); setSelected([block.id]); },
    duplicate: (ids: string[]) => {
      const copies = blocks.filter(b => ids.includes(b.id)).map(b => ({ ...b, id: newId(), x: b.x + 24, y: b.y + 24, props: { ...b.props } }));
      commit([...blocks, ...copies]);
      setSelected(copies.map(c => c.id));
    },
    remove: (ids: string[]) => { commit(blocks.filter(b => !ids.includes(b.id))); setSelected([]); },
    clear: () => { commit([]); setSelected([]); },
    reorder: (ids: string[], order: Order) => commit(reorder(blocks, ids, order)),
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo: () => { if (!past.length) return; setFuture(f => [blocks, ...f]); setBlocks(past[past.length - 1]); setPast(p => p.slice(0, -1)); },
    redo: () => { if (!future.length) return; setPast(p => [...p, blocks]); setBlocks(future[0]); setFuture(f => f.slice(1)); },
  };
}

export type ConstructorState = ReturnType<typeof useConstructor>;

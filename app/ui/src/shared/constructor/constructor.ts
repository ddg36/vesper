// Constructor: compose an interface by placing vesper's basics on a canvas,
// next to real screen frames. Visual phase: the design lives in the view
// (local state with undo); saving it is the logic step. Pure helpers here
// (align, distribute, order, snap, code) are tested in constructor.test.ts.
import { useState } from 'preact/hooks';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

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
  /** What a container (a row, a card) holds, in order: they flow inside it, so their x and y mean nothing. */
  children?: Block[];
}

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

/** `props`: what the basic starts with (its `meta.tsx`'s). */
export function newBlock(type: string, x: number, y: number, props: Block['props'] = {}): Block {
  if (type === 'frame') return { id: newId(), kind: 'frame', type, x, y, w: 375, h: 812, props: { label: 'Phone' } };
  return { id: newId(), kind: 'block', type, x, y, props: { ...props } };
}

// ---- the tree: blocks inside blocks ---------------------------------------

/** The block with this id, wherever it sits. */
export function findBlock(blocks: Block[], id: string): Block | undefined {
  for (const b of blocks) {
    if (b.id === id) return b;
    const inside = b.children && findBlock(b.children, id);
    if (inside) return inside;
  }
}

/** Every block through `fn`, the nested ones too (a block `fn` does not change keeps its identity). */
export function mapBlocks(blocks: Block[], fn: (b: Block) => Block): Block[] {
  return blocks.map(b => {
    const children = b.children && mapBlocks(b.children, fn);
    return fn(children && children.some((c, i) => c !== b.children![i]) ? { ...b, children } : b);
  });
}

/** Without these blocks, wherever they sit. */
export function removeBlocks(blocks: Block[], ids: string[]): Block[] {
  return blocks.filter(b => !ids.includes(b.id)).map(b => (b.children ? { ...b, children: removeBlocks(b.children, ids) } : b));
}

/** A block put last inside its container. */
export function addChild(blocks: Block[], parent: string, child: Block): Block[] {
  return mapBlocks(blocks, b => (b.id === parent ? { ...b, children: [...(b.children ?? []), child] } : b));
}

/** A nested block one place up (-1) or down (1) among its siblings. */
export function moveChild(blocks: Block[], id: string, delta: -1 | 1): Block[] {
  return mapBlocks(blocks, b => {
    const i = b.children?.findIndex(c => c.id === id) ?? -1;
    const j = i + delta;
    if (i < 0 || j < 0 || j >= b.children!.length) return b;
    const children = [...b.children!];
    [children[i], children[j]] = [children[j], children[i]];
    return { ...b, children };
  });
}

/** A copy with new ids all the way down. */
export function cloneBlock(b: Block): Block {
  return { ...b, id: newId(), props: { ...b.props }, ...(b.children ? { children: b.children.map(cloneBlock) } : {}) };
}

/** The container a nested block sits in, if any. */
export function parentOf(blocks: Block[], id: string): Block | undefined {
  for (const b of blocks) {
    if (b.children?.some(c => c.id === id)) return b;
    const up = b.children && parentOf(b.children, id);
    if (up) return up;
  }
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

const TEXT_PROPS = ['text', 'label', 'content', 'title'];

/** The design as TSX made of basics: top-level blocks positioned absolutely, nested ones in the flow of their
 *  container (frames are a reference, not part of what is exported). `metas`: how each basic names its tag. */
export function toCode(blocks: Block[], metas: Record<string, Pick<BasicMeta, 'tag' | 'drawnByTag'>> = {}): string {
  const tagOf = (b: Block) => metas[b.type]?.tag?.(b.props) ?? pascal(b.type);
  const attrs = (b: Block) => Object.entries(b.props)
    .filter(([k, v]) => !TEXT_PROPS.includes(k) && !metas[b.type]?.drawnByTag?.includes(k) && v !== '' && v !== false)
    .map(([k, v]) => (v === true ? ` ${k}` : typeof v === 'number' ? ` ${k}={${v}}` : ` ${k}="${String(v).replace(/"/g, '&quot;')}"`)).join('');
  const write = (b: Block, indent: string, style: string): string => {
    const tag = tagOf(b);
    const text = String(b.props.text ?? b.props.label ?? b.props.title ?? '');
    const open = `${tag}${attrs(b)}${style}`;
    if (b.children?.length) return `${indent}<${open}>\n${b.children.map(c => write(c, indent + '  ', '')).join('\n')}\n${indent}</${tag}>`;
    return text ? `${indent}<${open}>${text}</${tag}>` : `${indent}<${open} />`;
  };
  const body = blocks.filter(b => b.kind === 'block').map(b =>
    write(b, '      ', ` style={{ position: 'absolute', left: ${b.x}, top: ${b.y}${b.w ? `, width: ${b.w}` : ''}${b.h ? `, height: ${b.h}` : ''} }}`)).join('\n');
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
      commit(mapBlocks(blocks, b => (b.id === id ? { ...b, props: { ...b.props, [key]: value } } : b))),
    /** A block inside a container, last. */
    addChild: (parent: string, block: Block) => { commit(addChild(blocks, parent, block)); setSelected([block.id]); },
    moveChild: (id: string, delta: -1 | 1) => commit(moveChild(blocks, id, delta)),
    add: (block: Block) => { commit([...blocks, block]); setSelected([block.id]); },
    duplicate: (ids: string[]) => {
      const top = blocks.filter(b => ids.includes(b.id)).map(b => ({ ...cloneBlock(b), x: b.x + 24, y: b.y + 24 }));
      // A nested block is copied next to itself, inside the same container.
      const nested = ids.filter(id => !blocks.some(b => b.id === id) && findBlock(blocks, id)).map(id => ({ id, copy: cloneBlock(findBlock(blocks, id)!) }));
      let next = [...blocks, ...top];
      for (const { id, copy } of nested) {
        const parent = parentOf(next, id)!;
        next = mapBlocks(next, b => {
          if (b.id !== parent.id) return b;
          const at = b.children!.findIndex(c => c.id === id);
          return { ...b, children: [...b.children!.slice(0, at + 1), copy, ...b.children!.slice(at + 1)] };
        });
      }
      commit(next);
      setSelected([...top.map(c => c.id), ...nested.map(n => n.copy.id)]);
    },
    remove: (ids: string[]) => { commit(removeBlocks(blocks, ids)); setSelected([]); },
    clear: () => { commit([]); setSelected([]); },
    /** Another design in place of this one (one history step). */
    load: (next: Block[]) => { commit(next); setSelected([]); },
    reorder: (ids: string[], order: Order) => commit(reorder(blocks, ids, order)),
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo: () => { if (!past.length) return; setFuture(f => [blocks, ...f]); setBlocks(past[past.length - 1]); setPast(p => p.slice(0, -1)); },
    redo: () => { if (!future.length) return; setPast(p => [...p, blocks]); setBlocks(future[0]); setFuture(f => f.slice(1)); },
  };
}

export type ConstructorState = ReturnType<typeof useConstructor>;

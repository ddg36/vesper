// The Board's camera: world points (frames, notes, strokes) drawn at
// `screen = world × zoom + pan`. Zooming keeps the point under the pointer
// still; fitting frames everything with a margin. Pure; the Board is
// view/canvas/Board.tsx.

import { zoomAround } from '../../../../../components/basics/board/board.ts';

export interface Camera { x: number; y: number; zoom: number }
export interface Box { x: number; y: number; w: number; h: number }

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 2.5;
const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** Zoom by `factor` around the screen point (sx, sy): the board basic's maths, with this board's limits. */
export function zoomAt(cam: Camera, factor: number, sx: number, sy: number): Camera {
  const { x, y, z } = zoomAround({ x: cam.x, y: cam.y, z: cam.zoom }, sx, sy, factor, { min: MIN_ZOOM, max: MAX_ZOOM });
  return { x, y, zoom: z };
}

/** The camera that shows every box inside a `room` with `pad` around. */
export function fit(boxes: Box[], room: { w: number; h: number }, pad = 40): Camera {
  if (!boxes.length) return { x: 0, y: 0, zoom: 1 };
  const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y));
  const x1 = Math.max(...boxes.map(b => b.x + b.w)), y1 = Math.max(...boxes.map(b => b.y + b.h));
  const zoom = clamp(Math.min((room.w - pad * 2) / (x1 - x0), (room.h - pad * 2) / (y1 - y0)));
  return { zoom, x: (room.w - (x1 - x0) * zoom) / 2 - x0 * zoom, y: (room.h - (y1 - y0) * zoom) / 2 - y0 * zoom };
}

/** The world point under a screen point. */
export const toWorld = (cam: Camera, sx: number, sy: number) => ({ x: (sx - cam.x) / cam.zoom, y: (sy - cam.y) / cam.zoom });

export interface Frame {
  id: string;
  kind: 'page' | 'image' | 'note';
  title: string;
  x: number; y: number; w: number; h: number;
  /** page: the document; image: its URL; note: its text. */
  body: string;
  /** Who put it there (a note's author, a variant's maker). */
  by?: string;
}
export interface Arrow { from: string; to: string }

const PAGE = { w: 1280, h: 800 };
const VARIANT = { w: 880, h: 550, gap: 80 };
const NOTE = { w: 280, h: 190, gap: 40 };
const SHOT = { w: 320, h: 220, gap: 40 };

/** A first board for a canvas: its page, the variants beside it (an arrow
 *  from the page to each), the agent's notes under it, the images below. */
export function boardOf(page: { title: string; doc: string } | null, variants: { id: string; label: string; note: string; doc: string }[],
  notes: { id: string; text: string; by: string }[], images: { title: string; url: string }[]): { frames: Frame[]; arrows: Arrow[] } {
  const frames: Frame[] = [];
  const arrows: Arrow[] = [];
  if (page) frames.push({ id: 'page', kind: 'page', title: page.title, body: page.doc, x: 0, y: 0, ...PAGE });
  variants.forEach((v, i) => {
    frames.push({ id: `variant-${v.id}`, kind: 'page', title: `${v.label} · ${v.note}`, body: v.doc, x: PAGE.w + 200, y: i * (VARIANT.h + VARIANT.gap), w: VARIANT.w, h: VARIANT.h });
    if (page) arrows.push({ from: 'page', to: `variant-${v.id}` });
  });
  const below = page ? PAGE.h + 100 : 0;
  notes.forEach((n, i) => frames.push({ id: `note-${n.id}`, kind: 'note', title: n.by, by: n.by, body: n.text, x: i * (NOTE.w + NOTE.gap), y: below, w: NOTE.w, h: NOTE.h }));
  const shots = below + (notes.length ? NOTE.h + 100 : 0);
  images.forEach((img, i) => frames.push({ id: `image-${i}`, kind: 'image', title: img.title, body: img.url, x: i * (SHOT.w + SHOT.gap), y: shots, w: SHOT.w, h: SHOT.h }));
  return { frames, arrows };
}

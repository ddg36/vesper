// The geometry of a crop: the picture always covers the frame; the frame
// shows a window of it, scaled. Offsets are where the picture's top-left
// corner sits, in frame pixels (0 or less).
import { zoomAround } from '../board/board.ts';

/** The scale at which a picture just covers the frame. */
export const coverScale = (iw: number, ih: number, fw: number, fh: number) => Math.max(fw / iw, fh / ih);

/** The offset kept so the picture still covers the frame. */
export function clampOffset(x: number, y: number, iw: number, ih: number, scale: number, fw: number, fh: number) {
  const clamp = (v: number, lo: number) => Math.min(0, Math.max(lo, v));
  return { x: clamp(x, fw - iw * scale), y: clamp(y, fh - ih * scale) };
}

/** Zooming keeps the point under (px, py) of the frame where it was: the board's maths, with no limits (the caller's). */
export function zoomAt(x: number, y: number, from: number, to: number, px: number, py: number) {
  const view = zoomAround({ x, y, z: from }, px, py, to / from, { min: 0, max: Infinity });
  return { x: view.x, y: view.y };
}

/** The part of the picture the frame shows, in the picture's own pixels. */
export const sourceRect = (x: number, y: number, scale: number, fw: number, fh: number) => ({ sx: (0 - x) / scale, sy: (0 - y) / scale, sw: fw / scale, sh: fh / scale });

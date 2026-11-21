// The board's maths, apart from the component so it can be tested and used by anything.
export interface View { x: number; y: number; z: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Limits { min: number; max: number }

export const HOME: View = { x: 0, y: 0, z: 1 };
export const LIMITS: Limits = { min: 0.1, max: 10 };

/** Zoom by `f`, keeping the screen point (sx, sy) where it is. */
export function zoomAround(v: View, sx: number, sy: number, f: number, { min, max }: Limits = LIMITS): View {
  const z = Math.min(max, Math.max(min, v.z * f));
  return { z, x: sx - ((sx - v.x) / v.z) * z, y: sy - ((sy - v.y) / v.z) * z };
}

/** The view that shows `box` (in drawing units) centred in a `w` × `h` board. */
export function fitView(box: Box | null, w: number, h: number, pad = 80, { min, max }: Limits = LIMITS): View {
  if (!box) return HOME;
  const z = Math.min(max, Math.max(min, Math.min(w / (box.w + pad), h / (box.h + pad))));
  return { z, x: w / 2 - (box.x + box.w / 2) * z, y: h / 2 - (box.y + box.h / 2) * z };
}

/** What a `w` × `h` board shows through `v`, in drawing units. */
export const visibleArea = (v: View, w: number, h: number): Box => ({ x: -v.x / v.z, y: -v.y / v.z, w: w / v.z, h: h / v.z });

/** Middle-click auto-pan: a stationary pointer does nothing, distance controls speed. */
export const middlePanVelocity = (delta: number): number =>
  Math.sign(delta) * Math.min(24, Math.max(0, Math.abs(delta) - 14) * 0.14);

/** The grid's cell in drawing units: `base` doubled or halved until it lands between 26 and 110 px. */
export function gridStep(z: number, base = 40) {
  let step = base;
  while (step * z < 26) step *= 2;
  while (step * z > 110) step /= 2;
  return step;
}

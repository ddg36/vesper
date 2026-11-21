// Normalize wheel deltas for Vesper's horizontally scrolling controls.
// Browser wheel coordinates are pixels, lines or pages (DOM_DELTA_*).
// Use the dominant axis, keeping precision-trackpad horizontal gestures.
export function horizontalWheelDelta(
  deltaX: number, deltaY: number, deltaMode = 0, height = 600,
): number {
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return 0;
  const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
  const scale = deltaMode === 1 ? 16 : deltaMode === 2 ? Math.max(1, height) : 1;
  return delta * scale;
}

// Image comparisons are always exported in the same orientation as the visible curtain:
// original on the left, edited on the right. No UI controls are included in the PNG.
export type CompareMode = 'edited' | 'original' | 'split';

export const splitPixel = (width: number, position: number) =>
  Math.round(width * Math.max(0, Math.min(100, position)) / 100);

/** Map the divider's stage position to an image coordinate after zoom and pan. */
export function curtainPixel(position: number, stageWidth: number, view: { x: number; z: number }, imageX: number, scale = 1) {
  return Math.round(((stageWidth * Math.max(0, Math.min(100, position)) / 100 - view.x) / view.z - imageX) * scale);
}

/** Gallery/plain viewer: determine which image pixel the screen-space divider crosses. */
export function screenCurtainPixel(position: number, stage: { left: number; width: number }, image: { left: number; width: number }, imageWidth: number) {
  if (!image.width) return splitPixel(imageWidth, position);
  const screenX = stage.left + stage.width * Math.max(0, Math.min(100, position)) / 100;
  return Math.round((screenX - image.left) * imageWidth / image.width);
}

function pngOf(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG export failed')), 'image/png'));
}

export async function combinePng(before: Blob, after: Blob, mode: CompareMode, position: number, pixel?: number): Promise<Blob> {
  if (mode === 'original') return before;
  if (mode === 'edited') return after;
  const [original, edited] = await Promise.all([createImageBitmap(before), createImageBitmap(after)]);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = edited.width;
    canvas.height = edited.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    const x = Math.max(0, Math.min(canvas.width, pixel ?? splitPixel(canvas.width, position)));
    const fit = Math.min(canvas.width / original.width, canvas.height / original.height);
    const ow = original.width * fit, oh = original.height * fit;
    ctx.drawImage(original, (canvas.width - ow) / 2, (canvas.height - oh) / 2, ow, oh);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, 0, canvas.width - x, canvas.height);
    ctx.clip();
    ctx.drawImage(edited, 0, 0);
    ctx.restore();
    if (x > 0 && x < canvas.width) {
      ctx.fillStyle = 'rgba(0, 0, 0, .55)';
      ctx.fillRect(x - 1, 0, 2, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x, 0, 1, canvas.height);
    }
    return await pngOf(canvas);
  } finally {
    original.close();
    edited.close();
  }
}

/** Rasterize an image URL; URLs, data URIs and SVGs all become clipboard-compatible PNG. */
export async function sourcePng(src: string): Promise<Blob> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = src;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(img, 0, 0);
  return pngOf(canvas);
}

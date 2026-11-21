// What an image costs a vision model, roughly: models of the Qwen-VL family
// (llama.cpp's mmproj among them) cut it into 28 px patches after shrinking
// it under about a megapixel. An estimate to weigh a picture before sending
// it, never a count: each model decides its own.

const PATCH = 28;
const MAX_PIXELS = 1280 * PATCH * PATCH;

export function visionTokens(w: number, h: number): number {
  if (!(w > 0 && h > 0)) return 0;
  const shrink = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
  return Math.ceil((w * shrink) / PATCH) * Math.ceil((h * shrink) / PATCH);
}

/** 1234 → "1.2k". */
export const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

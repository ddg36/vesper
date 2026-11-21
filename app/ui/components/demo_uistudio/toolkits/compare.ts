// The drawing model supplies the source render; basics owns comparison compositing.
import { bbox, pictureOf, toSvg, type El } from './model.ts';
import { toPng } from './export.ts';
import { combinePng, type CompareMode } from '../../basics/lightbox/compare.ts';
export { splitPixel, curtainPixel } from '../../basics/lightbox/compare.ts';

export async function comparisonPng(original: El, edited: El[], mode: CompareMode, position: number, ink: string, pixel?: number): Promise<Blob> {
  const picture = pictureOf(edited);
  const area = mode === 'original' ? bbox(original) : picture.area ?? bbox(original);
  const render = (els: El[]) => toPng(toSvg(els, 'none', ink, area), 1);
  if (mode === 'original') return render([original]);
  if (mode === 'edited') return render(picture.els);
  const [before, after] = await Promise.all([render([original]), render(picture.els)]);
  return combinePng(before, after, mode, position, pixel);
}

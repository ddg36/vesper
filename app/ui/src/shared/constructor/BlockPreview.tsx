// A block drawn with the real basic it stands for (a Button on the canvas is vesper's Button). Basics without a
// `meta.tsx` show their name. The same drawing the saved designs use.
import { renderBlock } from '/ui/components/demo_constructor/Rendered.tsx';
import type { Block } from './constructor.ts';

export function BlockPreview({ block }: { block: Block }) {
  return renderBlock(block);
}

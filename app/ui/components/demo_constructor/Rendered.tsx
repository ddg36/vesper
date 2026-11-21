import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { METAS } from './registry.ts';
import './rendered.css';

/** A block as the Constructor keeps it: a basic (or a frame) at a place, with props and, for a container, nested blocks. */
export interface LayoutBlock {
  id: string;
  kind: 'frame' | 'block';
  type: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  props: Record<string, string | number | boolean>;
  children?: LayoutBlock[];
}

/** What the Constructor saves: the blocks of a design. */
export interface LayoutDoc { v: 1; blocks: LayoutBlock[] }

/** One block drawn with the real basic it stands for (a Button is vesper's Button). A basic without a `meta.tsx` shows its name. */
export function renderBlock(block: LayoutBlock): any {
  const meta = METAS[block.type];
  if (!meta) return <Badge variant="outline">{block.type}</Badge>;
  return meta.render(block.props, block.children?.map(child => <span class="vesper-rendered-kid" key={child.id}>{renderBlock(child)}</span>));
}

/** A saved design drawn as it was placed: the frames as outlines, the blocks where they sit. */
export function Rendered({ doc }: { doc: LayoutDoc }) {
  const width = Math.max(1, ...doc.blocks.map(b => b.x + (b.w ?? 320)));
  const height = Math.max(1, ...doc.blocks.map(b => b.y + (b.h ?? 80)));
  return (
    <div class="vesper-rendered">
      <div class="vesper-rendered-world" style={{ width: `${width + 40}px`, height: `${height + 40}px` }}>
        {doc.blocks.map(b => (
          <div key={b.id} class={['vesper-rendered-block', b.kind === 'frame' && 'is-frame'].filter(Boolean).join(' ')}
            style={{ left: `${b.x}px`, top: `${b.y}px`, width: b.w ? `${b.w}px` : undefined, height: b.h ? `${b.h}px` : undefined }}>
            {b.kind === 'frame' ? <span class="vesper-rendered-frame-label">{String(b.props.label)} · {b.w}×{b.h}</span> : renderBlock(b)}
          </div>
        ))}
      </div>
    </div>
  );
}

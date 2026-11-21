import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Row, Stack } from './Layout.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { direction: 'column', gap: 2 },
  fields: [{ key: 'direction', kind: 'select', options: ['column', 'row'] }, { key: 'gap', kind: 'number' }],
  container: true,
  tag: p => (p.direction === 'row' ? 'Row' : 'Stack'),
  drawnByTag: ['direction'],
  render: (p, kids) => {
    const Box = p.direction === 'row' ? Row : Stack;
    return <Box gap={Math.min(6, Math.max(0, Number(p.gap))) as 2}>{kids?.length ? kids : <Badge variant="outline">{p.direction}</Badge>}</Box>;
  },
};

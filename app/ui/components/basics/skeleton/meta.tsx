import { Skeleton } from './Skeleton.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { width: 160, height: 16 },
  fields: [{ key: 'width', kind: 'number' }, { key: 'height', kind: 'number' }],
  render: p => <Skeleton style={{ width: Number(p.width), height: Number(p.height) }} />,
};

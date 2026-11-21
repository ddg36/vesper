import { Progress } from './Progress.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { value: 60 },
  fields: [{ key: 'value', kind: 'number' }],
  render: p => <Progress value={Number(p.value)} />,
};

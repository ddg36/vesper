import { VesperLogo } from './VesperLogo.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { size: 24, wordmark: true },
  fields: [{ key: 'size', kind: 'number' }, { key: 'wordmark', kind: 'bool' }],
  render: p => <VesperLogo size={Number(p.size)} withWordmark={!!p.wordmark} />,
};

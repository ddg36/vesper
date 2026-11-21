import { InputOTP } from './InputOTP.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { length: 6 },
  fields: [{ key: 'length', kind: 'number' }],
  render: p => <InputOTP length={Math.min(12, Math.max(1, Number(p.length)))} value="" onChange={() => {}} />,
};

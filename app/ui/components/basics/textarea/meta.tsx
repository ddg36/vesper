import { Textarea } from './Textarea.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { placeholder: 'Write something…', value: '', rows: 3 },
  fields: [{ key: 'placeholder', kind: 'text' }, { key: 'value', kind: 'text' }, { key: 'rows', kind: 'number' }],
  render: p => <Textarea placeholder={p.placeholder} value={p.value} rows={Number(p.rows)} readOnly />,
};

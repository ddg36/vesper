import { Input } from './Input.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { placeholder: 'Type here…', type: 'text', value: '' },
  fields: [{ key: 'placeholder', kind: 'text' }, { key: 'value', kind: 'text' }, { key: 'type', kind: 'select', options: ['text', 'number', 'url', 'email', 'password'] }],
  render: p => <Input type={p.type} placeholder={p.placeholder} value={p.value} readOnly />,
};

import { InputGroup, InputGroupAddon, InputGroupInput } from './InputGroup.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { addon: 'https://', placeholder: 'your-site.com' },
  fields: [{ key: 'addon', kind: 'text' }, { key: 'placeholder', kind: 'text' }],
  render: p => <InputGroup><InputGroupAddon>{p.addon}</InputGroupAddon><InputGroupInput placeholder={p.placeholder} readOnly /></InputGroup>,
};

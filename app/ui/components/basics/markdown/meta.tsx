import { Markdown } from './Markdown.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { text: '# Title\n\nSome **bold** text and `code`.' },
  fields: [{ key: 'text', kind: 'text' }],
  render: p => <Markdown text={String(p.text).replace(/\\n/g, '\n')} />,
};

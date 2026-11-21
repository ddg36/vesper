import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './Collapsible.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { title: 'Show more', content: 'Hidden until it is opened.', open: false },
  fields: [{ key: 'title', kind: 'text' }, { key: 'content', kind: 'text' }, { key: 'open', kind: 'bool' }],
  render: p => <Collapsible key={String(p.open)} defaultOpen={!!p.open}><CollapsibleTrigger>{p.title}</CollapsibleTrigger><CollapsibleContent>{p.content}</CollapsibleContent></Collapsible>,
};

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './Empty.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { icon: 'bookmark', title: 'Nothing saved yet', description: 'Items you save will show up here.' },
  fields: [{ key: 'icon', kind: 'text' }, { key: 'title', kind: 'text' }, { key: 'description', kind: 'text' }],
  render: p => <Empty><EmptyHeader><EmptyMedia icon={p.icon} /><EmptyTitle>{p.title}</EmptyTitle><EmptyDescription>{p.description}</EmptyDescription></EmptyHeader></Empty>,
};

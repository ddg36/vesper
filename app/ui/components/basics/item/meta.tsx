import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from './Item.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { title: 'vesper update', description: 'New components in the gallery.', icon: 'bookmark', variant: 'outline' },
  fields: [{ key: 'title', kind: 'text' }, { key: 'description', kind: 'text' }, { key: 'icon', kind: 'text' }, { key: 'variant', kind: 'select', options: ['default', 'outline'] }],
  render: p => <Item variant={p.variant}><ItemMedia icon={p.icon} /><ItemContent><ItemTitle>{p.title}</ItemTitle><ItemDescription>{p.description}</ItemDescription></ItemContent></Item>,
};

import { Button } from '/ui/components/basics/button/Button.tsx';
import { ButtonGroup } from './ButtonGroup.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { labels: 'One, Two, Three', orientation: 'horizontal' },
  fields: [{ key: 'labels', kind: 'text' }, { key: 'orientation', kind: 'select', options: ['horizontal', 'vertical'] }],
  render: p => <ButtonGroup orientation={p.orientation}>{listOf(p.labels).map(l => <Button key={l}>{l}</Button>)}</ButtonGroup>,
};

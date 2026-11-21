import { Card, CardContent, CardHeader, CardTitle } from './Card.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { title: 'Card title', content: 'What this card is about.' },
  fields: [{ key: 'title', kind: 'text' }, { key: 'content', kind: 'text' }],
  container: true,
  render: (p, kids) => <Card><CardHeader><CardTitle>{p.title}</CardTitle></CardHeader><CardContent>{p.content}{kids}</CardContent></Card>,
};

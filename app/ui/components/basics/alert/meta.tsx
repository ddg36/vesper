import { Alert } from './Alert.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { text: 'Heads up.', tone: 'info' },
  fields: [{ key: 'text', kind: 'text' }, { key: 'tone', kind: 'select', options: ['info', 'ok', 'warn', 'err'] }],
  render: p => <Alert tone={p.tone}>{p.text}</Alert>,
};

import { TypographyLarge, TypographyMuted, TypographyP } from './Typography.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { text: 'Some text', tone: 'normal' },
  fields: [{ key: 'text', kind: 'text' }, { key: 'tone', kind: 'select', options: ['normal', 'muted', 'large'] }],
  tag: p => ({ large: 'TypographyLarge', muted: 'TypographyMuted' } as Record<string, string>)[String(p.tone)] ?? 'TypographyP',
  drawnByTag: ['tone'],
  render: p => (p.tone === 'large' ? <TypographyLarge>{p.text}</TypographyLarge> : p.tone === 'muted' ? <TypographyMuted>{p.text}</TypographyMuted> : <TypographyP>{p.text}</TypographyP>),
};

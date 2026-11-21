import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { AspectRatio } from './AspectRatio.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { ratio: 1.78, text: '16:9' },
  fields: [{ key: 'ratio', kind: 'number' }, { key: 'text', kind: 'text' }],
  render: p => <AspectRatio ratio={Number(p.ratio) || 1}><TypographyMuted>{p.text}</TypographyMuted></AspectRatio>,
};

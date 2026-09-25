import { TypographyH1, TypographyH2, TypographyH3, TypographyH4, TypographyP, TypographyBlockquote, TypographyList, TypographyInlineCode, TypographyLead, TypographyLarge, TypographySmall, TypographyMuted } from './Typography.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={4} style="max-width:480px;">
      <TypographyH1>vesper, in order</TypographyH1>
      <TypographyLead>A real component library, built from scratch, with no legacy code.</TypographyLead>
      <TypographyH2>Introduction</TypographyH2>
      <TypographyP>It started as a cleanup of <TypographyInlineCode>ui/components/</TypographyInlineCode> and became a whole system, one component at a time.</TypographyP>
      <TypographyBlockquote>"Nothing made up, real code" -- the rule of the whole port.</TypographyBlockquote>
      <TypographyH3>Component checklist</TypographyH3>
      <TypographyList>
        <li>Reuse what already exists, when it fits.</li>
        <li>Otherwise build it from scratch, without importing old code.</li>
        <li>Always verify live, over CDP.</li>
      </TypographyList>
      <TypographyH4>Technical detail</TypographyH4>
      <TypographyLarge>Preact + TSX, built with Vite.</TypographyLarge>
      <TypographySmall>Updated just now.</TypographySmall>
      <TypographyMuted>End of the basics list.</TypographyMuted>
    </Stack>;
}

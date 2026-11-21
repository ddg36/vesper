// Detective tab: how much a text weighs for a model before sending it —
// tokens (estimated locally), characters, words, and how much of a context
// window it would take.
import { useState } from 'preact/hooks';
import { Card, CardDescription, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Grid, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Progress } from '/ui/components/basics/progress/Progress.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyH3, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { estimate, WINDOWS } from '../scripts/estimate';
import './detective.css';

const short = (n: number) => (n >= 1_000_000 ? `${n / 1_000_000}M` : `${Math.round(n / 1024)}k`);

export function DetectiveTokens() {
  const [text, setText] = useState('');
  const e = estimate(text);
  const tiles: [string, string][] = [
    [t('detective.tokens'), e.tokens.toLocaleString()],
    [t('detective.chars'), e.chars.toLocaleString()],
    [t('detective.words'), e.words.toLocaleString()],
    [t('detective.per_token'), e.tokens ? (e.chars / e.tokens).toFixed(1) : '—'],
  ];
  return (
    <Stack gap={3} className="vesper-detective">
      <TypographyH3>{t('detective.title')}</TypographyH3>
      <TypographyMuted>{t('detective.intro')}</TypographyMuted>
      <Textarea rows={10} className="vesper-detective-text" value={text} spellcheck={false} placeholder={t('detective.placeholder')} aria-label={t('detective.title')}
        onInput={(ev: any) => setText(ev.currentTarget.value)} />
      <TypographyMuted>{t('detective.breakdown', { base: e.base, cjk: e.cjk, code: e.code })}</TypographyMuted>
      <Grid gap={3} min="150px">
        {tiles.map(([label, value]) => (
          <Card key={label} size="sm"><CardHeader><CardDescription>{label}</CardDescription><CardTitle className="vesper-detective-value">{value}</CardTitle></CardHeader></Card>
        ))}
      </Grid>
      <Stack gap={2}>
        {WINDOWS.map(w => (
          <Stack key={w} gap={1}>
            <TypographyMuted>{t('detective.window', { window: short(w), percent: Math.min(999, Math.round((e.tokens / w) * 100)) })}</TypographyMuted>
            <Progress value={Math.min(100, (e.tokens / w) * 100)} />
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

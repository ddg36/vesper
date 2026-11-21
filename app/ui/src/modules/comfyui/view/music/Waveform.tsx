// The shape of a song, to look at and to point at. Repainting has worked since
// the engine was first measured — YuE2 latents are 25 a second and both sides
// of a masked region come back bit for bit — and the only thing missing was
// somewhere to click. This is that somewhere.
// Mirror of the /songs/peaks and /repaint routes.
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Waveform as BasicWaveform } from '/ui/components/basics/waveform/Waveform.tsx';
import { t } from '../../../../i18n';
import * as forge from '../../scripts/music/forge';

/// Shorter than this and a region is a click rather than a selection.
const LEAST = 0.4;

export function Waveform({ song, busy, onRepaint }: { song: forge.Song; busy: boolean; onRepaint: (start: number, end: number) => void }) {
  const [shape, setShape] = useState<forge.Peaks | null>(null);
  const [failed, setFailed] = useState('');
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);

  useEffect(() => {
    setShape(null);
    setFailed('');
    setFrom(null);
    setTo(null);
    forge.peaks(song.path).then(setShape, err => setFailed(String((err as { message?: string })?.message ?? err)));
  }, [song.path]);

  const lo = from !== null && to !== null ? Math.min(from, to) : 0;
  const hi = from !== null && to !== null ? Math.max(from, to) : 0;
  const long = hi - lo >= LEAST;

  if (failed) return <TypographyMuted>{failed}</TypographyMuted>;
  if (!shape) return <Row gap={2}><Spinner size={14} /><TypographyMuted>{t('suno.wave_reading')}</TypographyMuted></Row>;

  return (
    <Stack gap={1}>
      <BasicWaveform
        peaks={shape.peaks}
        seconds={shape.seconds}
        sections={shape.sections}
        from={from}
        to={to}
        onRangeChange={(f, tVal) => { setFrom(f); setTo(tVal); }}
        aria-label={t('suno.wave_about')}
      />

      <Row gap={2}>
        <TypographyMuted>
          {long ? t('suno.wave_region', { from: forge.clock(lo), to: forge.clock(hi) }) : t('suno.wave_pick')}
        </TypographyMuted>
        <Spacer />
        <TypographyMuted>{forge.clock(shape.seconds)}</TypographyMuted>
      </Row>

      {!shape.latent ? (
        <TypographyMuted>{t('suno.wave_no_latent')}</TypographyMuted>
      ) : (
        <Button size="sm" disabled={!long || busy} onClick={() => onRepaint(lo, hi)}>{t('suno.wave_repaint')}</Button>
      )}
    </Stack>
  );
}

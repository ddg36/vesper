// Mix mode: two to four of the person's own tracks become one arrangement.
// Nothing here costs a second of GPU. Each track is read into a score once,
// and from then on the key, the tempo, the roles, the fifteen combinations and
// the merged result are text operations in Rust — so the person can hear what
// fits, try every combination and look at the finished score before deciding
// to render it. Only the final button spends the card.
// Mirror of crate/src/features/comfyui/music/score.rs.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { type Track } from '../../../music/scripts/library';
import * as forge from '../../scripts/music/forge';
import { TrackSourcePicker, type TrackSource } from './TrackSourcePicker.tsx';
import { TrackAudioPreview } from './TrackAudioPreview.tsx';

/// The plan's four parts. A fifth would stop being an arrangement.
const SLOTS = 4;

interface Slot {
  role: forge.Role;
  title: string;
  source: TrackSource | null;
  sheet: forge.Sheet | null;
  reading: boolean;
  audio: number;
}

const empty = (): Slot[] => forge.ROLES.map(role =>
  ({ role, title: '', source: null, sheet: null, reading: false, audio: 100 }));

/// How a combination reads on its badge: one capital per role it holds. The
/// four roles start with four different letters in both languages, and the
/// badge carries the full names as its title.
const faceOf = (pick: number[], slots: Slot[]) => pick.map(i => t(`suno.role_${slots[i].role}`).slice(0, 1).toUpperCase()).join('+');

/// The tempo and the length come from the panel, where every mode shares them.
/// What belongs to a mix alone is how much of **each** track survives into it:
/// one song note for note under nothing but another's chords is an arrangement
/// decision, and it only exists when there is more than one source.
export function MixPanel({ tracks, bpm, seconds, busy, onRender }: { tracks: Track[]; bpm: number; seconds: number; busy: boolean; onRender: (abc: string, title: string) => void }) {
  const [slots, setSlots] = useState<Slot[]>(empty);
  const [at, setAt] = useState(-1);
  const versionRef = useRef<number[]>([0, 0, 0, 0]);
  const [merge, setMerge] = useState<forge.MergeMode>('counterpoint');
  const [pick, setPick] = useState<number[]>([]);
  const [sheet, setSheet] = useState<forge.Sheet | null>(null);
  const [fit, setFit] = useState<forge.Fit | null>(null);
  const [error, setError] = useState<string>('');

  const filled = slots.filter(s => s.sheet);
  /// The positions that actually hold a score: a mix of slots 1 and 3 is a mix
  /// of two parts, not of four with holes in it.
  const live = useMemo(() => slots.map((s, i) => (s.sheet ? i : -1)).filter(i => i >= 0), [slots]);

  const put = (n: number, change: Partial<Slot>) =>
    setSlots(list => list.map((slot, i) => i === n ? { ...slot, ...change } : slot));

  const clear = (n: number) => {
    versionRef.current[n] += 1;
    put(n, { title: '', source: null, reading: false, sheet: null });
    setAt(n);
  };

  const read = (n: number, choice: TrackSource) => {
    const version = ++versionRef.current[n];
    // Ocultar el selector en cuanto se elige un audio. El nombre de la pista
    // aparece en su ranura, en vez de dejar otro selector abierto arriba.
    setAt(-1);
    put(n, { title: choice.name, source: choice, reading: true, sheet: null });
    setError('');
    // Biblioteca y archivo del explorador comparten la misma ruta /score.
    forge.readScore({
      ...(choice.track ? { track: choice.track } : { source: choice.source }),
      mode: 'full',
    }).then(
      sh => {
        if (versionRef.current[n] === version) put(n, { sheet: sh, reading: false });
      },
      err => {
        if (versionRef.current[n] !== version) return;
        put(n, { reading: false, title: '', source: null, sheet: null });
        setError(String((err as { message?: string })?.message ?? err));
      },
    );
  };

  // Two parts in, say straight away whether they go together and how. This is
  // the answer that saves a render that was never going to work.
  useEffect(() => {
    const [a, b] = live;
    if (a === undefined || b === undefined) { setFit(null); return; }
    forge.fitting(slots[a].sheet!.abc, slots[b].sheet!.abc).then(f => { setFit(f); setMerge(f.suggest); }, () => setFit(null));
  }, [live.join(','), slots.map(s => s.sheet?.abc ?? '').join('|')]);

  // Every change re-merges, because merging is text: the score on screen is
  // always the one that would be rendered.
  useEffect(() => {
    if (live.length === 0) { setSheet(null); return; }
    const parts: forge.Part[] = live.map(i => ({ abc: slots[i].sheet!.abc, role: slots[i].role, title: slots[i].title, audio: slots[i].audio }));
    const chosen = pick.filter(i => live.includes(i)).map(i => live.indexOf(i));
    forge.mix({ parts, mode: merge, pick: chosen, seconds: seconds > 0 ? seconds : undefined, bpm: bpm > 0 ? bpm : undefined })
      .then(setSheet, () => setSheet(null));
  }, [live.join(','), slots.map(s => `${s.sheet?.abc ?? ''}${s.role}${s.audio}`).join('|'), merge, pick.join(','), seconds, bpm]);

  const grid = useMemo(() => (live.length > 1 ? forge.combinations(live.length).map(c => c.map(i => live[i])) : []), [live.join(',')]);

  return (
    <Stack gap={3}>
      <TypographyMuted>{t('suno.mix_about')}</TypographyMuted>

      <Stack gap={2}>
        {slots.map((slot, n) => (
          <Stack key={n} gap={1} className={slot.sheet ? 'vesper-comfyui-music-slot is-filled' : 'vesper-comfyui-music-slot'}>
            {slot.sheet ? (
              <>
                {/* The track is the subject: its name leads, its measurements
                    follow it, and the role it plays is the setting underneath. */}
                <Row gap={2} align="center">
                  <Badge variant="outline" title={t('suno.mix_part', { number: n + 1 })}>{n + 1}</Badge>
                  <span class="vesper-comfyui-music-part" title={slot.title}>{slot.title}</span>
                  <Spacer />
                  <TrackAudioPreview source={slot.source} />
                  <Button iconOnly icon="close" title={t('suno.source_remove')}
                    aria-label={t('suno.source_remove')} onClick={() => clear(n)} />
                </Row>
                <Row gap={1} wrap>
                  <Badge variant="outline">{slot.sheet.key}</Badge>
                  {slot.sheet.bpm ? <Badge variant="outline">{Math.round(slot.sheet.bpm)} BPM</Badge> : null}
                  <Badge variant="outline">{t('suno.bars', { count: slot.sheet.bars })}</Badge>
                  {slot.sheet.seconds ? <Badge variant="outline">{Math.round(slot.sheet.seconds)}s</Badge> : null}
                </Row>
                <ToggleGroup value={slot.role} onValueChange={(v: string | null) => v && put(n, { role: v as forge.Role })}>
                  {forge.ROLES.map(r => <ToggleGroupItem key={r} value={r}>{t(`suno.role_${r}`)}</ToggleGroupItem>)}
                </ToggleGroup>
                <Row gap={2}>
                  <Slider value={[slot.audio]} min={0} max={100} step={5} label={t('suno.audio_influence')}
                    format={(v: number) => `${Math.round(v)}%`} onValueChange={([v]: number[]) => put(n, { audio: v })} />
                  <span class={slot.audio === 100 ? 'vesper-comfyui-music-dial-value is-default' : 'vesper-comfyui-music-dial-value'}>{slot.audio}%</span>
                </Row>
                {slot.audio < 100 ? <TypographyMuted>{t(`suno.influence_${forge.influenceOf(slot.audio)}`)}</TypographyMuted> : null}
              </>
            ) : (
              /* An empty slot offers one thing. A role cannot be chosen for a
                 track that is not there yet, so it is not offered either. */
              <Button onClick={() => setAt(n === at ? -1 : n)}
                disabled={slot.reading} variant={at === n ? 'secondary' : 'outline'}>
                {slot.reading ? <><Spinner size={14} /> {slot.title}</> :
                  at === n ? t('suno.mix_cancel_source') :
                    t('suno.mix_add_part', { number: n + 1 })}
              </Button>
            )}
            {at === n && !slot.sheet && !slot.reading && (
              <Stack gap={1} className="vesper-music-mix-picker">
                <TrackSourcePicker key={n} tracks={tracks}
                  onSelect={choice => read(n, choice)}
                  maxFiles={slots.filter(item => !item.sheet && !item.reading).length}
                  onSelectMany={choices => {
                    const available = [n, ...slots.map((_, i) => i)].filter((index, i, all) =>
                      all.indexOf(index) === i && !slots[index].sheet && !slots[index].reading);
                    choices.slice(0, available.length).forEach((choice, i) => read(available[i], choice));
                  }}
                  disabled={busy || slot.reading} />
              </Stack>
            )}
          </Stack>
        ))}
      </Stack>

      {error ? <TypographyMuted>{error}</TypographyMuted> : null}

      {fit ? (
        <Stack gap={1}>
          <Row gap={2}>
            <TypographyMuted>{t('suno.mix_fit')}</TypographyMuted>
            <Spacer />
            <Badge variant={fit.score >= 70 ? 'green' : fit.score >= 45 ? 'blue' : 'outline'}>{fit.score} / 100</Badge>
          </Row>
          <TypographyMuted>
            {t('suno.mix_fit_about', { keys: fit.key_distance, tempo: fit.tempo_ratio.toFixed(2), suggest: t(`suno.merge_${fit.suggest}`) })}
          </TypographyMuted>
          {fit.shared_sections.length > 0 ? (
            <Row gap={1} wrap>{fit.shared_sections.map(s => <Badge key={s} variant="outline">{s}</Badge>)}</Row>
          ) : null}
        </Stack>
      ) : null}

      {filled.length > 0 && (
        <>
          <Stack gap={1}>
            <TypographyMuted>{t('suno.mix_how')}</TypographyMuted>
            <ToggleGroup value={merge} onValueChange={(v: string | null) => v && setMerge(v as forge.MergeMode)}>
              {forge.MERGES.map(m => <ToggleGroupItem key={m} value={m}>{t(`suno.merge_${m}`)}</ToggleGroupItem>)}
            </ToggleGroup>
            <TypographyMuted>{t(`suno.merge_${merge}_about`)}</TypographyMuted>
          </Stack>

          {grid.length > 1 && (
            <Stack gap={1}>
              <TypographyMuted>{t('suno.mix_combos', { count: grid.length })}</TypographyMuted>
              <Row gap={1} wrap className="vesper-comfyui-music-presets">
                <Badge variant={pick.length === 0 ? 'green' : 'outline'} onClick={() => setPick([])}>{t('suno.mix_all')}</Badge>
                {grid.map(combo => (
                  <Badge key={combo.join(',')} variant={pick.join(',') === combo.join(',') ? 'green' : 'outline'}
                    title={combo.map(i => slots[i].title).join(' + ')} onClick={() => setPick(combo)}>
                    {faceOf(combo, slots)}
                  </Badge>
                ))}
              </Row>
              <TypographyMuted>{t('suno.mix_combos_about')}</TypographyMuted>
            </Stack>
          )}

        </>
      )}

      {sheet ? (
        <Stack gap={1}>
          <Row gap={1} wrap>
            <TypographyMuted>{t('suno.mix_result')}</TypographyMuted>
            <Spacer />
            <Badge variant="outline">{sheet.key}</Badge>
            {sheet.bpm ? <Badge variant="outline">{Math.round(sheet.bpm)} BPM</Badge> : null}
            <Badge variant="outline">{t('suno.bars', { count: sheet.bars })}</Badge>
            {sheet.seconds ? <Badge variant="blue">{Math.round(sheet.seconds)}s</Badge> : null}
            <Badge variant="outline">{t('suno.voices', { count: sheet.voices.length })}</Badge>
          </Row>
          <div class="vesper-comfyui-music-score">{sheet.abc}</div>
          <Button variant="primary" disabled={busy} onClick={() => onRender(sheet.abc, sheet.title || t('suno.mix_title'))}>
            {t('suno.mix_render')}
          </Button>
        </Stack>
      ) : null}
    </Stack>
  );
}

// Studio: one track decoded in the browser — its waveform per channel, the
// same waveform as the rack would leave it, the rack's transfer curve, and
// what the file is (length, sample rate, channels, size). A click on the
// waveform moves the playhead; the rack beside it is the live one.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';
import { peaksOf, preview, transferDb, type Peaks } from '../scripts/dynamics';
import type { Engine, Rack } from '../scripts/engine';
import { label, type Track } from '../scripts/library';
import { clock } from '../scripts/queue';
import type { Cue, CueDraft } from '../scripts/cues';
import { RackPanel } from './RackPanel';

interface Analysis { peaks: Peaks; seconds: number; rate: number; channels: number; bytes: number }

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';

function drawWave(canvas: HTMLCanvasElement, a: Analysis, shaped: Peaks, at: number) {
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const g = canvas.getContext('2d')!;
  g.scale(ratio, ratio);
  g.clearRect(0, 0, w, h);
  const lane = h / a.peaks.channels.length;
  const draw = (p: Peaks, color: string) => {
    g.fillStyle = color;
    p.channels.forEach((ch, c) => {
      const mid = lane * c + lane / 2;
      for (let x = 0; x < w; x++) {
        const b = Math.floor((x / w) * p.bins);
        const top = mid - ch.maxs[b] * (lane / 2 - 2);
        const bottom = mid - ch.mins[b] * (lane / 2 - 2);
        g.fillRect(x, top, 1, Math.max(1, bottom - top));
      }
    });
  };
  draw(a.peaks, css('--vesper-border'));
  draw(shaped, css('--vesper-accent'));
  g.fillStyle = css('--vesper-text');
  g.fillRect((at / Math.max(1e-6, a.seconds)) * w, 0, 1.5, h);
  g.font = '10px sans-serif';
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300].find(s => (s * w) / a.seconds >= 80) ?? 600;
  for (let s = 0; s <= a.seconds; s += step) g.fillText(clock(s), (s / a.seconds) * w + 3, 10);
}

function drawCurve(canvas: HTMLCanvasElement, rack: Rack) {
  const ratio = window.devicePixelRatio || 1;
  const size = canvas.clientWidth;
  canvas.width = size * ratio;
  canvas.height = size * ratio;
  const g = canvas.getContext('2d')!;
  g.scale(ratio, ratio);
  g.clearRect(0, 0, size, size);
  const px = (db: number) => ((db + 60) / 60) * size;
  g.strokeStyle = css('--vesper-border');
  g.beginPath(); g.moveTo(0, size); g.lineTo(size, 0); g.stroke();
  g.strokeStyle = css('--vesper-accent');
  g.lineWidth = 2;
  g.beginPath();
  for (let x = -60; x <= 0; x += 0.5) {
    const y = Math.max(-60, Math.min(0, transferDb(x, rack)));
    x === -60 ? g.moveTo(px(x), size - px(y)) : g.lineTo(px(x), size - px(y));
  }
  g.stroke();
}

export function Studio({ track, current, time, rack, preset, engine, activeCueId, activeCueLoop, onRack, onListen, onSeek, onPlayCue, onToggleCueLoop }: {
  track: Track | null; current: Track | undefined; time: number; rack: Rack; preset: string; engine: Engine | null;
  activeCueId: string | null; activeCueLoop: boolean;
  onRack: (rack: Rack, preset: string) => void; onListen: (track: Track) => void; onSeek: (seconds: number) => void;
  onPlayCue: (track: Track, cue: Cue) => void; onToggleCueLoop: (track: Track, cue: Cue) => void;
}) {
  const [analysis, setAnalysis] = useState<Analysis | 'loading' | { error: string } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [cues, setCues] = useState<Cue[]>([]);
  const [cueLoading, setCueLoading] = useState(false);
  const [cueSaving, setCueSaving] = useState(false);
  const [cueError, setCueError] = useState<string | null>(null);
  const [cueLabel, setCueLabel] = useState('');
  const [cueStart, setCueStart] = useState(0);
  const [cueEnd, setCueEnd] = useState(15);
  const wave = useRef<HTMLCanvasElement>(null);
  const curve = useRef<HTMLCanvasElement>(null);
  const live = track && current?.path === track.path;

  useEffect(() => {
    if (!track) return;
    let cancelled = false;
    setAnalysis('loading');
    (async () => {
      const res = await fetch(`/api/music/file?path=${encodeURIComponent(track.path)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = await res.arrayBuffer();
      const ctx = new OfflineAudioContext(1, 1, 44100);
      const buffer = await ctx.decodeAudioData(bytes.slice(0));
      const data = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => buffer.getChannelData(c));
      if (!cancelled) setAnalysis({ peaks: peaksOf(data), seconds: buffer.duration, rate: buffer.sampleRate, channels: buffer.numberOfChannels, bytes: bytes.byteLength });
    })().catch(e => !cancelled && setAnalysis({ error: String(e?.message ?? e) }));
    return () => { cancelled = true; };
  }, [track?.path]);

  useEffect(() => {
    if (!track) { setCues([]); return; }
    let cancelled = false;
    setCueLoading(true);
    setCueError(null);
    setCues([]);
    setCueStart(0);
    setCueEnd(15);
    api<{ path: string; cues: Cue[] }>(`/music/cues?path=${encodeURIComponent(track.path)}`)
      .then(result => { if (!cancelled) setCues(result.cues ?? []); })
      .catch(error => { if (!cancelled) setCueError(errorText(error?.code ?? 'music.bad_cues')); })
      .finally(() => { if (!cancelled) setCueLoading(false); });
    return () => { cancelled = true; };
  }, [track?.path]);

  const ready = analysis && analysis !== 'loading' && !('error' in analysis) ? analysis : null;
  const persistCues = async (next: CueDraft[]) => {
    if (!track) return false;
    setCueSaving(true);
    setCueError(null);
    try {
      const saved = await api<{ path: string; cues: Cue[] }>('/music/cues', { path: track.path, cues: next }, 'PUT');
      setCues(saved.cues ?? []);
      return true;
    } catch (error: any) {
      setCueError(errorText(error?.code ?? 'music.bad_cues'));
      return false;
    } finally {
      setCueSaving(false);
    }
  };
  const addCue = async () => {
    const max = ready?.seconds ?? 86400;
    if (cueStart < 0 || cueEnd <= cueStart || cueEnd > max) {
      setCueError(t('music.cue_invalid'));
      return;
    }
    const saved = await persistCues([...cues, { start: cueStart, end: cueEnd, label: cueLabel.trim() || null }]);
    if (saved) setCueLabel('');
  };
  const setCueBoundary = (cue: Cue, boundary: 'start' | 'end') => {
    const value = Math.round(time * 10) / 10;
    if ((boundary === 'start' && value >= cue.end) || (boundary === 'end' && value <= cue.start)) {
      setCueError(t('music.cue_invalid'));
      return;
    }
    void persistCues(cues.map(item => item.id === cue.id ? { ...item, [boundary]: value } : item));
  };
  useEffect(() => { if (ready && wave.current) drawWave(wave.current, ready, preview(ready.peaks, ready.seconds, rack), live ? time : 0); }, [ready, rack, time, zoom, live]);
  useEffect(() => { if (curve.current) drawCurve(curve.current, rack); }, [rack]);

  if (!track) {
    return <Stack grow align="center" justify="center"><Empty><EmptyHeader><EmptyMedia icon="chart" /><EmptyTitle>{t('music.studio_empty')}</EmptyTitle></EmptyHeader></Empty></Stack>;
  }
  return (
    <Stack gap={4} grow overflow="scroll-y" className="vesper-music-studio">
      <Stack gap={2} className="vesper-music-studio-main">
        <Row gap={2} wrap>
          <strong class="vesper-music-now" title={track.path}>{label(track)}</strong>
          <Button size="sm" icon="play" variant={live ? 'ghost' : 'primary'} onClick={() => onListen(track)}>{t(live ? 'music.listening' : 'music.listen')}</Button>
        </Row>
        {analysis === 'loading' && <Row gap={2}><Spinner size={14} /> {t('music.analyzing')}</Row>}
        {analysis && typeof analysis === 'object' && 'error' in analysis && <Alert tone="err" icon="warning">{t('music.cannot_analyze')} {analysis.error}</Alert>}
        {ready && (
          <>
            <Row gap={3} wrap>
              <TypographyMuted>{clock(ready.seconds)}</TypographyMuted>
              <TypographyMuted>{(ready.rate / 1000).toFixed(1)} kHz</TypographyMuted>
              <TypographyMuted>{ready.channels === 1 ? t('music.mono') : t('music.channels', { count: ready.channels })}</TypographyMuted>
              <TypographyMuted>{(ready.bytes / 1024 / 1024).toFixed(1)} MB</TypographyMuted>
              <Stack gap={0} className="vesper-music-studio-zoom"><Slider value={[zoom]} min={1} max={10} step={1} label={t('music.zoom')} format={(v: number) => `${v}×`} onValueChange={([v]: number[]) => setZoom(v)} /></Stack>
            </Row>
            <div class="vesper-music-studio-scroll">
              <canvas ref={wave} class="vesper-music-studio-wave" style={{ width: `${zoom * 100}%` }}
                onClick={(e: MouseEvent) => {
                  const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
                  const seconds = ((e.clientX - r.left) / r.width) * ready.seconds;
                  live ? onSeek(seconds) : onListen(track);
                }} />
            </div>
            <TypographyMuted>{t('music.studio_hint')}</TypographyMuted>
          </>
        )}
        <Stack gap={2} className="vesper-music-cues">
          <Row gap={2} align="center" wrap>
            <Stack gap={0} grow minW={0}>
              <strong>{t('music.cues')}</strong>
              <TypographyMuted>{t('music.cues_hint')}</TypographyMuted>
            </Stack>
            {cueLoading && <Spinner size={14} />}
          </Row>
          {cueError && <Alert tone="err" icon="warning">{cueError}</Alert>}
          <Row gap={2} wrap className="vesper-music-cue-form">
            <Input className="vesper-music-cue-label" value={cueLabel} placeholder={t('music.cue_label')} aria-label={t('music.cue_label')}
              onInput={(e: any) => setCueLabel(e.currentTarget.value)} />
            <Input className="vesper-music-cue-number" type="number" min={0} max={ready?.seconds ?? 86400} step={0.1} value={cueStart}
              aria-label={t('music.cue_start')} onInput={(e: any) => setCueStart(Number(e.currentTarget.value))} />
            <Button size="sm" variant="ghost" disabled={!live || cueSaving} onClick={() => setCueStart(Math.round(time * 10) / 10)}>{t('music.cue_mark_start')}</Button>
            <Input className="vesper-music-cue-number" type="number" min={0} max={ready?.seconds ?? 86400} step={0.1} value={cueEnd}
              aria-label={t('music.cue_end')} onInput={(e: any) => setCueEnd(Number(e.currentTarget.value))} />
            <Button size="sm" variant="ghost" disabled={!live || cueSaving} onClick={() => setCueEnd(Math.round(time * 10) / 10)}>{t('music.cue_mark_end')}</Button>
            <Button size="sm" variant="primary" disabled={cueSaving || cueLoading || !track || !Number.isFinite(cueStart) || !Number.isFinite(cueEnd)}
              onClick={() => void addCue()}>{t('music.cue_add')}</Button>
          </Row>
          {!cueLoading && cues.length === 0 && <TypographyMuted>{t('music.cues_empty')}</TypographyMuted>}
          <Stack gap={1} className="vesper-music-cue-list">
            {cues.map(cue => (
              <Row key={cue.id} gap={2} align="center" wrap className="vesper-music-cue-row">
                <Stack gap={0} grow minW={0}>
                  <strong>{cue.label || `${clock(cue.start)} – ${clock(cue.end)}`}</strong>
                  <TypographyMuted>{clock(cue.start)} – {clock(cue.end)}</TypographyMuted>
                </Stack>
                <Button size="sm" variant={activeCueId === cue.id ? 'primary' : 'ghost'} icon="play" disabled={cueSaving}
                  onClick={() => track && onPlayCue(track, cue)}>{t('music.cue_play')}</Button>
                <Button iconOnly size="sm" variant={activeCueId === cue.id && activeCueLoop ? 'primary' : 'ghost'} icon="repeat"
                  title={t(activeCueId === cue.id && activeCueLoop ? 'music.cue_looping' : 'music.cue_loop')}
                  aria-label={t(activeCueId === cue.id && activeCueLoop ? 'music.cue_looping' : 'music.cue_loop')}
                  className={activeCueId === cue.id && activeCueLoop ? 'vesper-music-on' : ''} disabled={cueSaving}
                  onClick={() => track && onToggleCueLoop(track, cue)} />
                <Button size="sm" variant="ghost" disabled={!live || cueSaving || time >= cue.end}
                  onClick={() => setCueBoundary(cue, 'start')}>{t('music.cue_set_start')}</Button>
                <Button size="sm" variant="ghost" disabled={!live || cueSaving || time <= cue.start}
                  onClick={() => setCueBoundary(cue, 'end')}>{t('music.cue_set_end')}</Button>
                <Button iconOnly size="sm" variant="ghost" icon="close" title={t('music.cue_remove')} aria-label={t('music.cue_remove')} disabled={cueSaving}
                  onClick={() => void persistCues(cues.filter(item => item.id !== cue.id))} />
              </Row>
            ))}
          </Stack>
        </Stack>
        <Stack gap={1}>
          <TypographyMuted>{t('music.transfer')}</TypographyMuted>
          <canvas ref={curve} class="vesper-music-studio-curve" />
        </Stack>
      </Stack>
      <RackPanel rack={rack} preset={preset} engine={engine} onChange={onRack} />
    </Stack>
  );
}

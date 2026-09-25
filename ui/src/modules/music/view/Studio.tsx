// Studio: one track decoded in the browser — its waveform per channel, the
// same waveform as the rack would leave it, the rack's transfer curve, and
// what the file is (length, sample rate, channels, size). A click on the
// waveform moves the playhead; the rack beside it is the live one.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { peaksOf, preview, transferDb, type Peaks } from '../scripts/dynamics';
import type { Engine, Rack } from '../scripts/engine';
import { label, type Track } from '../scripts/library';
import { clock } from '../scripts/queue';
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

export function Studio({ track, current, time, rack, preset, engine, onRack, onListen, onSeek }: {
  track: Track | null; current: Track | undefined; time: number; rack: Rack; preset: string; engine: Engine | null;
  onRack: (rack: Rack, preset: string) => void; onListen: (track: Track) => void; onSeek: (seconds: number) => void;
}) {
  const [analysis, setAnalysis] = useState<Analysis | 'loading' | { error: string } | null>(null);
  const [zoom, setZoom] = useState(1);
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

  const ready = analysis && analysis !== 'loading' && !('error' in analysis) ? analysis : null;
  useEffect(() => { if (ready && wave.current) drawWave(wave.current, ready, preview(ready.peaks, ready.seconds, rack), live ? time : 0); }, [ready, rack, time, zoom, live]);
  useEffect(() => { if (curve.current) drawCurve(curve.current, rack); }, [rack]);

  if (!track) {
    return <Stack grow align="center" justify="center"><Empty><EmptyHeader><EmptyMedia icon="chart" /><EmptyTitle>{t('music.studio_empty')}</EmptyTitle></EmptyHeader></Empty></Stack>;
  }
  return (
    <div class="vesper-music-studio">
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
        <Stack gap={1}>
          <TypographyMuted>{t('music.transfer')}</TypographyMuted>
          <canvas ref={curve} class="vesper-music-studio-curve" />
        </Stack>
      </Stack>
      <RackPanel rack={rack} preset={preset} engine={engine} onChange={onRack} />
    </div>
  );
}

// The audio rack: a preset, or the compressor / makeup / limiter by hand,
// and meters of what each stage takes off right now.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Progress } from '/ui/components/basics/progress/Progress.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { PRESETS, type Engine, type Meter, type Rack } from '../scripts/engine';

function Knob({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <Stack gap={0} className="vesper-music-rack-knob">
      <TypographyMuted>{label}</TypographyMuted>
      <Slider value={[value]} min={min} max={max} step={step} label={label} format={(v: number) => `${v}${unit}`} onValueChange={([v]: number[]) => onChange(v)} />
    </Stack>
  );
}

function Meters({ engine }: { engine: Engine | null }) {
  const [m, setM] = useState<Meter | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // Hidden tabs stay mounted: the meters only run while they are on screen.
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const next = engine?.meter() ?? null;
      setM(prev => (prev && next && prev.compressorDb === next.compressorDb && prev.limiterDb === next.limiterDb && prev.outputDb === next.outputDb ? prev : next));
      frame = requestAnimationFrame(tick);
    };
    const watch = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting) frame = requestAnimationFrame(tick);
    });
    if (box.current) watch.observe(box.current);
    return () => { watch.disconnect(); cancelAnimationFrame(frame); };
  }, [engine]);
  const bar = (db: number) => Math.min(100, Math.abs(db) * 5);
  return (
    <div ref={box}>
    <Stack gap={1} className="vesper-music-rack-meters">
      <Row gap={2}><TypographyMuted>GR</TypographyMuted><Stack gap={0} grow><Progress value={bar(m?.compressorDb ?? 0)} /></Stack><span>{(m?.compressorDb ?? 0).toFixed(1)} dB</span></Row>
      <Row gap={2}><TypographyMuted>LIMIT</TypographyMuted><Stack gap={0} grow><Progress value={bar(m?.limiterDb ?? 0)} /></Stack><span>{(m?.limiterDb ?? 0).toFixed(1)} dB</span></Row>
      <Row gap={2}><TypographyMuted>OUT</TypographyMuted><Stack gap={0} grow><Progress value={Math.max(0, 100 + (m?.outputDb ?? -100) * 1.6)} /></Stack><span>{Math.max(-60, m?.outputDb ?? -60).toFixed(1)} dB</span></Row>
    </Stack>
    </div>
  );
}

export function RackPanel({ rack, preset, engine, onChange }: { rack: Rack; preset: string; engine: Engine | null; onChange: (rack: Rack, preset: string) => void }) {
  const c = rack.compressor;
  const set = (patch: Partial<Rack>) => onChange({ ...rack, ...patch }, 'custom');
  const comp = (patch: Partial<Rack['compressor']>) => set({ compressor: { ...c, ...patch } });
  const lim = (patch: Partial<Rack['limiter']>) => set({ limiter: { ...rack.limiter, ...patch } });
  return (
    <Stack gap={3} className="vesper-music-rack">
      <ToggleGroup value={preset} onValueChange={(v: string | null) => v && PRESETS[v] && onChange(PRESETS[v], v)}>
        {Object.keys(PRESETS).map(p => <ToggleGroupItem key={p} value={p}>{t(`music.preset.${p}`)}</ToggleGroupItem>)}
      </ToggleGroup>
      <Row gap={2}><Switch checked={c.enabled} onCheckedChange={(v: boolean) => comp({ enabled: v })} aria-label={t('music.compressor')} /><strong>{t('music.compressor')}</strong></Row>
      <div class="vesper-music-rack-grid">
        <Knob label={t('music.threshold')} value={c.threshold} min={-60} max={0} step={1} unit=" dB" onChange={v => comp({ threshold: v })} />
        <Knob label={t('music.ratio')} value={c.ratio} min={1} max={20} step={0.5} unit=":1" onChange={v => comp({ ratio: v })} />
        <Knob label={t('music.knee')} value={c.knee} min={0} max={40} step={1} unit=" dB" onChange={v => comp({ knee: v })} />
        <Knob label={t('music.attack')} value={Math.round(c.attack * 1000)} min={1} max={200} step={1} unit=" ms" onChange={v => comp({ attack: v / 1000 })} />
        <Knob label={t('music.release')} value={Math.round(c.release * 1000)} min={20} max={1000} step={10} unit=" ms" onChange={v => comp({ release: v / 1000 })} />
        <Knob label={t('music.makeup')} value={rack.makeupDb} min={-12} max={18} step={0.5} unit=" dB" onChange={v => set({ makeupDb: v })} />
      </div>
      <Row gap={2}><Switch checked={rack.limiter.enabled} onCheckedChange={(v: boolean) => lim({ enabled: v })} aria-label={t('music.limiter')} /><strong>{t('music.limiter')}</strong></Row>
      <div class="vesper-music-rack-grid">
        <Knob label={t('music.ceiling')} value={rack.limiter.threshold} min={-12} max={0} step={0.5} unit=" dB" onChange={v => lim({ threshold: v })} />
        <Knob label={t('music.release')} value={Math.round(rack.limiter.release * 1000)} min={10} max={500} step={5} unit=" ms" onChange={v => lim({ release: v / 1000 })} />
      </div>
      <Meters engine={engine} />
    </Stack>
  );
}

// Stems mode: separate an existing track into vocal, drums, bass, other, etc.
// Visual panel first. It collects the choices the backend will turn into a
// ComfyUI graph. Demucs is present today; Mel-Band is shown as optional.
import { useMemo, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { label, type Track } from '../../../music/scripts/library';
import * as forge from '../../scripts/music/forge';

interface Source { track?: string; source?: string; name: string }

const STEM_IDS = ['vocals', 'drums', 'bass', 'other', 'guitar', 'piano', 'instrumental'] as const;
type StemId = typeof STEM_IDS[number];
const ENGINE_IDS = ['auto', 'demucs4', 'demucs6', 'melband'] as const;
type EngineId = typeof ENGINE_IDS[number];

const PRESETS = [
  { id: 'karaoke', engine: 'melband', stems: ['vocals', 'instrumental'] },
  { id: 'basic', engine: 'demucs4', stems: ['vocals', 'drums', 'bass', 'other'] },
  { id: 'extended', engine: 'demucs6', stems: ['vocals', 'drums', 'bass', 'other', 'guitar', 'piano'] },
  { id: 'drums', engine: 'demucs4', stems: ['drums'] },
  { id: 'bass', engine: 'demucs4', stems: ['bass'] },
] as const;

export function StemsPanel({ tracks, source, onSource, onClear, busy, engines, workspace, onSeparate }: { tracks: Track[]; source: Source | null; onSource: (s: Source) => void; onClear: () => void; busy: boolean; engines: forge.Engines | null; workspace: string; onSeparate: (body: forge.StemsRequest) => void }) {
  const [query, setQuery] = useState('');
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [engine, setEngine] = useState<EngineId>('auto');
  const [stems, setStems] = useState<StemId[]>(['vocals', 'drums', 'bass', 'other']);
  const [shifts, setShifts] = useState(0);
  const [overlap, setOverlap] = useState(0.25);
  const [segment, setSegment] = useState(44);
  const [device, setDevice] = useState<'cuda' | 'cpu'>('cuda');

  const found = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return tracks.filter(tr => `${label(tr)} ${tr.artist ?? ''} ${tr.path}`.toLowerCase().includes(needle)).slice(0, 12);
  }, [query, tracks]);

  const melbandReady = engines?.engines.find(e => e.id === 'melband')?.ready ?? false;
  const demucs4Ready = engines?.engines.find(e => e.id === 'demucs4')?.ready ?? true;
  const demucs6Ready = engines?.engines.find(e => e.id === 'demucs6')?.ready ?? demucs4Ready;
  const isVisible = (id: StemId, eng: EngineId) => {
    if (id === 'instrumental') return eng === 'melband' && melbandReady;
    if (id === 'guitar' || id === 'piano') return eng === 'demucs6' && demucs6Ready;
    return true;
  };
  const autoEngine = (): EngineId => {
    if (melbandReady && stems.length === 2 && stems.includes('vocals') && stems.includes('instrumental')) return 'melband';
    if (demucs4Ready) return 'demucs4';
    if (demucs6Ready) return 'demucs6';
    return 'demucs4';
  };
  const effectiveEngine: EngineId = engine === 'auto' ? autoEngine() : engine;
  const visibleStems = STEM_IDS.filter(id => isVisible(id, effectiveEngine));
  const supported = stems.length > 0 && stems.every(s => isVisible(s, effectiveEngine));
  const engineReady = effectiveEngine === 'melband' ? melbandReady : effectiveEngine === 'demucs6' ? demucs6Ready : demucs4Ready;
  const canRun = !!source && supported && !busy && engineReady;

  const prune = (eng: EngineId, list: StemId[]) => {
    const next = list.filter(s => isVisible(s, eng));
    return next.length > 0 ? next : ['vocals', 'drums', 'bass', 'other'] as StemId[];
  };
  const toggleStem = (id: StemId) => setStems(list => list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
  const chooseEngine = (eng: EngineId) => {
    const resolved = eng === 'auto' ? autoEngine() : eng;
    setEngine(eng);
    setStems(prev => prune(resolved, prev));
  };
  const applyPreset = (p: typeof PRESETS[number]) => {
    let eng: EngineId = p.engine;
    if (eng === 'melband' && !melbandReady) eng = demucs4Ready ? 'demucs4' : demucs6Ready ? 'demucs6' : 'demucs4';
    if (eng === 'demucs6' && !demucs6Ready) eng = demucs4Ready ? 'demucs4' : 'demucs6';
    let next: StemId[] = [...p.stems] as StemId[];
    if (!melbandReady && next.includes('instrumental')) next = next.map(s => (s === 'instrumental' ? 'other' : s));
    setEngine(eng);
    setStems(prune(eng, next));
  };

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    setUploading(true);
    forge.sendSource(file).then(r => onSource({ source: r.source, name: file.name }), () => undefined).finally(() => setUploading(false));
  };

  return (
    <Stack gap={3}>
      <TypographyMuted>{t('suno.stems_hint')}</TypographyMuted>

      <Stack gap={2} className='vesper-comfyui-music-section'>
        <Row gap={2}><span class='vesper-comfyui-music-label'>{t('suno.stems_source')}</span><Spacer /></Row>
        {source ? (
          <Row gap={2} className='vesper-comfyui-music-source-row'>
            <Badge variant='green' title={source.name}>{source.name}</Badge>
            <Spacer />
            <Button onClick={onClear}>{t('suno.clear')}</Button>
          </Row>
        ) : (
          <Stack gap={2}>
            <Stack gap={1} className={over ? 'vesper-comfyui-music-drop is-over' : 'vesper-comfyui-music-drop'}
              onDragOver={(e: DragEvent) => { e.preventDefault(); setOver(true); }}
              onDragLeave={() => setOver(false)}
              onDrop={drop}>
              {uploading ? <Spinner size={16} /> : <TypographyMuted>{t('suno.drop_hint')}</TypographyMuted>}
            </Stack>
            <Input type='search' value={query} placeholder={t('suno.search_track')} aria-label={t('suno.search_track')}
              onInput={(e: any) => setQuery(e.currentTarget.value)} />
            <Stack gap={0} className='vesper-comfyui-music-results'>
              {found.map(tr => (
                <Row key={tr.path} gap={2} className='vesper-comfyui-music-song'>
                  <Button onClick={() => { onSource({ track: tr.path, name: label(tr) }); setQuery(''); }}>{t('suno.pick')}</Button>
                  <Stack gap={0} grow>
                    <span>{label(tr)}</span>
                    {tr.artist ? <TypographyMuted>{tr.artist}</TypographyMuted> : null}
                  </Stack>
                </Row>
              ))}
            </Stack>
          </Stack>
        )}
      </Stack>

      <Stack gap={2} className='vesper-comfyui-music-section'>
        <Row gap={2}><span class='vesper-comfyui-music-label' title={t('suno.stems_engine_about')}>{t('suno.stems_engine')}</span><Spacer /></Row>
        <Row gap={1} wrap className='vesper-comfyui-music-presets'>
          {ENGINE_IDS.map(id => (
            <Badge key={id} variant={engine === id ? 'green' : 'outline'}
              title={id === 'melband' && !melbandReady ? t('suno.stems_missing_melband') : t(`suno.stems_engine_${id}_about`)}
              onClick={() => chooseEngine(id)}>
              {t(`suno.stems_engine_${id}`)}
            </Badge>
          ))}
        </Row>
        <TypographyMuted>{t(`suno.stems_engine_${effectiveEngine}_about`)}</TypographyMuted>
      </Stack>

      <Stack gap={2} className='vesper-comfyui-music-section'>
        <Row gap={2}><span class='vesper-comfyui-music-label'>{t('suno.stems_presets')}</span><Spacer /></Row>
        <Row gap={1} wrap className='vesper-comfyui-music-presets'>
          {PRESETS.map(p => (
            <Badge key={p.id} variant='outline' title={t(`suno.stems_preset_${p.id}_about`)} onClick={() => applyPreset(p)}>
              {t(`suno.stems_preset_${p.id}`)}
            </Badge>
          ))}
        </Row>
      </Stack>

      <Stack gap={2} className='vesper-comfyui-music-section'>
        <Row gap={2}><span class='vesper-comfyui-music-label'>{t('suno.stems_stems')}</span><Spacer /><Badge variant='outline'>{stems.length}</Badge></Row>
        <Row gap={1} wrap className='vesper-comfyui-music-presets'>
          {visibleStems.map(id => (
            <Badge key={id} variant={stems.includes(id) ? 'green' : 'outline'} onClick={() => toggleStem(id)}>
              {t(`suno.stem_${id}`)}
            </Badge>
          ))}
        </Row>
      </Stack>

      <Stack gap={2} className='vesper-comfyui-music-section'>
        <Row gap={2}><span class='vesper-comfyui-music-label'>{t('suno.stems_quality')}</span><Spacer /></Row>
        <Row gap={2}>
          <Stack gap={0} grow>
            <Slider value={[shifts]} min={0} max={4} step={1} label={t('suno.stems_shifts')}
              format={(v: number) => `${Math.round(v)}`} onValueChange={([v]: number[]) => setShifts(v)} />
          </Stack>
          <span class='vesper-comfyui-music-dial-value'>{shifts}</span>
        </Row>
        <TypographyMuted>{t('suno.stems_shifts_about')}</TypographyMuted>
        <Row gap={2}>
          <Stack gap={0} grow>
            <Slider value={[overlap]} min={0} max={0.9} step={0.05} label={t('suno.stems_overlap')}
              format={(v: number) => `${Math.round(v * 100)}%`} onValueChange={([v]: number[]) => setOverlap(v)} />
          </Stack>
          <span class='vesper-comfyui-music-dial-value'>{Math.round(overlap * 100)}%</span>
        </Row>
        <Row gap={2}>
          <Stack gap={0} grow>
            <Slider value={[segment]} min={10} max={120} step={1} label={t('suno.stems_segment')}
              format={(v: number) => `${Math.round(v)}s`} onValueChange={([v]: number[]) => setSegment(v)} />
          </Stack>
          <span class='vesper-comfyui-music-dial-value'>{segment}s</span>
        </Row>
        <ToggleGroup value={device} onValueChange={(v: string | null) => v && setDevice(v as 'cuda' | 'cpu')}>
          <ToggleGroupItem value='cuda'>{t('suno.stems_device_cuda')}</ToggleGroupItem>
          <ToggleGroupItem value='cpu'>{t('suno.stems_device_cpu')}</ToggleGroupItem>
        </ToggleGroup>
      </Stack>

      {effectiveEngine === 'melband' && !melbandReady ? <TypographyMuted>{t('suno.stems_missing_melband')}</TypographyMuted> : null}

      <Button type='button' variant='primary' disabled={!canRun}
        onClick={() => onSeparate({ ...(source?.track ? { track: source.track } : { source: source?.source ?? '' }), engine: effectiveEngine, stems: prune(effectiveEngine, stems), shifts, overlap, segment, device, workspace })}>
        {busy ? <Spinner size={14} /> : t('suno.stems_separate')}
      </Button>
    </Stack>
  );
}

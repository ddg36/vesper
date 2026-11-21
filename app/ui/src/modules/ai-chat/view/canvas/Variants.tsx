// Variants side by side (A / B / C…), or one of them over the original
// under a curtain swiped across; the person keeps one, or asks to mix them
// ("A's header with C's colors"). Variants will be blueprints: exact edits
// over the canvas's files (docs/ideas.md § Canvas × UI Studio).
import { useMemo, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { t } from '../../../../i18n';
import { previewDoc } from '../../scripts/canvas/canvas';
import { type CanvasFile, compose } from '../../scripts/canvas/files';
import { Screen, useRoom, type Width } from './Preview';

export interface Variant { id: string; label: string; note: string; files: CanvasFile[] }

const docOf = (files: CanvasFile[]) => {
  const page = compose(files);
  return page ? previewDoc('html', page) : '';
};

function Column({ label, note, doc, width, action }: { label: string; note: string; doc: string; width: Width; action?: any }) {
  const [ref, room] = useRoom();
  return (
    <Stack gap={2} className="vesper-canvas-variant">
      <Row gap={2}>
        <Badge className="vesper-canvas-variant-label">{label}</Badge>
        <span class="vesper-canvas-variant-note">{note}</span>
      </Row>
      <Stack gap={0} grow minH={0} minW={0} align="center" className="vesper-canvas-stage" elRef={ref}>{doc && <Screen doc={doc} width={width === 'fill' ? room.w : width} room={room} />}</Stack>
      {action}
    </Stack>
  );
}

export function Variants({ original, variants, width, onKeep, onMix }: {
  original: CanvasFile[]; variants: Variant[]; width: Width;
  onKeep: (variant: Variant) => void; onMix: (text: string) => void;
}) {
  const [how, setHow] = useState<'side' | 'curtain'>('side');
  const [against, setAgainst] = useState(variants[0]?.id);
  const [cut, setCut] = useState(50);
  const [mix, setMix] = useState('');
  const [ref, room] = useRoom();
  const base = useMemo(() => docOf(original), [original]);
  const chosen = variants.find(v => v.id === against) ?? variants[0];
  const chosenDoc = useMemo(() => (chosen ? docOf(chosen.files) : ''), [chosen]);
  const w = width === 'fill' ? room.w : width;
  return (
    <Stack gap={2} className="vesper-canvas-variants" h="fill">
      <Row gap={2} wrap>
        <ToggleGroup value={how} onValueChange={(v: 'side' | 'curtain') => v && setHow(v)}>
          <ToggleGroupItem value="side" icon="split"><span>{t('canvas.side_by_side')}</span></ToggleGroupItem>
          <ToggleGroupItem value="curtain" icon="layers"><span>{t('canvas.curtain')}</span></ToggleGroupItem>
        </ToggleGroup>
        {how === 'curtain' && (
          <ToggleGroup value={chosen?.id} onValueChange={(v: string) => v && setAgainst(v)}>
            {variants.map(v => <ToggleGroupItem key={v.id} value={v.id}>{v.label}</ToggleGroupItem>)}
          </ToggleGroup>
        )}
        {how === 'curtain' && <Slider value={[cut]} onValueChange={([v]: number[]) => setCut(v)} min={0} max={100} label={t('canvas.curtain')} className="vesper-canvas-cut" />}
      </Row>
      {how === 'side' ? (
        <div class="vesper-canvas-variant-grid" style={{ gridTemplateColumns: `repeat(${variants.length}, minmax(0, 1fr))` }}>
          {variants.map(v => (
            <Column key={v.id} label={v.label} note={v.note} doc={docOf(v.files)} width={width}
              action={<Button size="sm" variant="outline" icon="check" onClick={() => onKeep(v)}>{t('canvas.keep_variant', { label: v.label })}</Button>} />
          ))}
        </div>
      ) : (
        <Stack gap={2} grow>
          <Row gap={2}>
            <Badge variant="outline">{t('canvas.original')}</Badge>
            <Spacer />
            <Badge className="vesper-canvas-variant-label">{chosen?.label}</Badge>
            <span class="vesper-canvas-variant-note">{chosen?.note}</span>
          </Row>
          <Stack gap={0} grow minH={0} minW={0} align="center" className="vesper-canvas-stage vesper-canvas-curtain-stage" elRef={ref}>
            <Screen doc={base} width={w} room={room}>
              <div class="vesper-canvas-over" style={{ clipPath: `inset(0 0 0 ${cut}%)` }}>
                <Screen doc={chosenDoc} width={w} room={room} />
              </div>
              <span class="vesper-canvas-curtain" style={{ left: `${cut}%` }} />
            </Screen>
          </Stack>
          {chosen && <Row><Spacer /><Button size="sm" variant="outline" icon="check" onClick={() => onKeep(chosen)}>{t('canvas.keep_variant', { label: chosen.label })}</Button></Row>}
        </Stack>
      )}
      <Row gap={2}>
        <Input value={mix} placeholder={t('canvas.mix_placeholder')} aria-label={t('canvas.mix_placeholder')} className="vesper-canvas-grow"
          onInput={(e: Event) => setMix((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' && mix.trim()) { onMix(mix.trim()); setMix(''); } }} />
        <Button icon="wand" disabled={!mix.trim()} onClick={() => { onMix(mix.trim()); setMix(''); }}>{t('canvas.mix')}</Button>
      </Row>
    </Stack>
  );
}

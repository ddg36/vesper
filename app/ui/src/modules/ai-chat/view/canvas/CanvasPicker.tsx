// The chat's canvases (Canvas mode): open one, or start a new one, named or
// left blank for an automatic name.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import type { CanvasEntry } from '../../scripts/canvas/useCanvas';

const when = (ms: number) => new Date(ms).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });

export function CanvasPicker({ canvases, onChoose, onCreate, onClose }: {
  canvases: CanvasEntry[]; onChoose: (folder: string) => void; onCreate: (name: string) => void; onClose: () => void;
}) {
  const [name, setName] = useState('');
  return (
    <Stack gap={0} className="vesper-canvas">
      <Row gap={2} className="vesper-canvas-head">
        <Icon name="palette" size={15} class="vesper-canvas-mark" />
        <span class="vesper-canvas-title">{t('canvas.picker_title')}</span>
        <span class="vesper-canvas-grow" />
        <Button iconOnly size="sm" variant="ghost" icon="close" title={t('canvas.close')} onClick={onClose} />
      </Row>
      <Stack gap={2} className="vesper-canvas-body">
        {canvases.length === 0 && <TypographyMuted>{t('canvas.picker_empty')}</TypographyMuted>}
        {canvases.map(c => (
          <button key={c.folder} type="button" class="vesper-canvas-pick-item" onClick={() => onChoose(c.folder)}>
            <Icon name="folder" size={16} />
            <span class="vesper-canvas-grow">{c.name}</span>
            <span class="vesper-canvas-muted">{t('canvas.files_count', { count: c.files })} · {when(c.updated)}</span>
          </button>
        ))}
        <Row as="form" gap={2} onSubmit={(e: Event) => { e.preventDefault(); onCreate(name.trim()); }}>
          <Input value={name} placeholder={t('canvas.new_name')} onInput={(e: any) => setName(e.currentTarget.value)} />
          <Button type="submit" variant="primary" icon="plus">{t('canvas.create')}</Button>
        </Row>
      </Stack>
    </Stack>
  );
}

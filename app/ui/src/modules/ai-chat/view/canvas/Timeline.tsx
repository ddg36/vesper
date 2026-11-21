// The canvas's timeline: every version (each agent edit is one; Pi's session
// keeps their diffs), the labeled checkpoints, and "now". Clicking a version
// shows the canvas as it was; from there it can come back as it is.
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../../i18n';
import type { CanvasFile } from '../../scripts/canvas/files';

export interface Version {
  id: string;
  /** When, as the person reads it (14:32). */
  time: string;
  /** Who made it: Pi, or the person. */
  by: string;
  /** A checkpoint's name. */
  label?: string;
  /** What was asked for it. */
  message?: string;
  files: CanvasFile[];
}

const FRAME_MS = 1200;

export function Timeline({ versions, viewing, onView, onCheckpoint }: {
  versions: Version[]; viewing: string | null;
  onView: (id: string | null) => void; onCheckpoint?: (label: string) => void;
}) {
  const [naming, setNaming] = useState(false);
  // Replay: every version in turn, oldest first, then back to now (a version's files load as it shows).
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const frames = [...versions.map(v => v.id), null];
    let i = 0;
    onView(frames[0]);
    const timer = setInterval(() => {
      if (++i >= frames.length) return setPlaying(false);
      onView(frames[i]);
    }, FRAME_MS);
    return () => clearInterval(timer);
  }, [playing]);
  const [label, setLabel] = useState('');
  const save = () => {
    if (label.trim()) onCheckpoint?.(label.trim());
    setNaming(false);
    setLabel('');
  };
  return (
    <Row gap={2} className="vesper-canvas-timeline">
      <Icon name="history" size={14} class="vesper-canvas-mark" />
      {versions.length > 1 && (
        <Button iconOnly size="sm" variant="ghost" icon={playing ? 'pause' : 'play'} title={t(playing ? 'canvas.replay_stop' : 'canvas.replay')} onClick={() => setPlaying(p => !p)} />
      )}
      <Row gap={0} className="vesper-canvas-track" scroll>
        {versions.map(v => (
          <button key={v.id} type="button" class={['vesper-canvas-stop', v.label && 'is-checkpoint', viewing === v.id && 'is-on'].filter(Boolean).join(' ')}
            title={[v.time, v.by, v.label, v.message].filter(Boolean).join(' · ')} onClick={() => onView(v.id)}>
            <span class="vesper-canvas-stop-dot">{v.label && <Icon name="bookmark" size={10} />}</span>
            <span class="vesper-canvas-stop-text">{v.label ?? v.time}</span>
          </button>
        ))}
        <button type="button" class={`vesper-canvas-stop is-now${viewing === null ? ' is-on' : ''}`} onClick={() => onView(null)}>
          <span class="vesper-canvas-stop-dot" />
          <span class="vesper-canvas-stop-text">{t('canvas.now')}</span>
        </button>
      </Row>
      <Spacer />
      {onCheckpoint && (naming ? (
        <Row gap={1}>
          <Input value={label} placeholder={t('canvas.checkpoint_name')} aria-label={t('canvas.checkpoint_name')} size="sm"
            onInput={(e: Event) => setLabel((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setNaming(false); }} />
          <Button size="sm" icon="check" onClick={save}>{t('canvas.save')}</Button>
        </Row>
      ) : (
        <Button size="sm" variant="ghost" icon="bookmark" onClick={() => setNaming(true)}>{t('canvas.checkpoint')}</Button>
      ))}
    </Row>
  );
}

// Time Machine: every checkpoint of the chat on one line, oldest to newest
// (its messages, its tools' files, the saves before restores). Scrub to a
// moment and see what the folder would lose and get back from now to then;
// restore the folder there, or branch the chat there (Pi's fork at that
// message, the folder back as it was before it).
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { type Checkpoint, momentOf, parseDiff } from '../../scripts/chat/checkpoints';
import { SplitDiff } from './RestoreDialog';

export function TimeMachine({ checkpoints, messageOf, diff, onRestore, onBranch, onClose }: {
  checkpoints: Checkpoint[]; messageOf: (checkpointId: string) => string | undefined; diff: (checkpointId: string) => Promise<string>;
  onRestore: (checkpoint: Checkpoint) => Promise<unknown>; onBranch: (entryId: string, checkpoint: Checkpoint) => Promise<unknown>; onClose: () => void;
}) {
  const line = [...checkpoints].sort((a, b) => a.at - b.at);
  const [at, setAt] = useState(Math.max(0, line.length - 1));
  const [shown, setShown] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const point = line[at];
  // The diff of the moment in view, fetched once the slider rests.
  useEffect(() => {
    if (!point) return;
    const wait = setTimeout(() => diff(point.id).then(text => setShown({ id: point.id, text }), () => setShown({ id: point.id, text: '' })), 250);
    return () => clearTimeout(wait);
  }, [point?.id]);
  const entryId = point && messageOf(point.id);
  const moment = point && momentOf(point);
  const act = (work: () => Promise<unknown>) => { setBusy(true); work().then(onClose, () => setBusy(false)); };
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-restore-dialog vesper-time-machine">
      <DialogHeader><DialogTitle>{t('chat.time_title')}</DialogTitle></DialogHeader>
      {!line.length ? <TypographyMuted>{t('chat.time_empty')}</TypographyMuted> : (
        <Stack gap={3}>
          <Row gap={1} wrap className="vesper-time-dots" role="list">
            {line.map((c, i) => (
              <button key={c.id} type="button" role="listitem" class={['vesper-time-dot', `is-${momentOf(c).kind}`, i === at && 'is-here'].filter(Boolean).join(' ')}
                title={`${new Date(c.at).toLocaleString()} · ${momentOf(c).text}`} onClick={() => setAt(i)} />
            ))}
          </Row>
          <Slider value={[at]} min={0} max={line.length - 1} step={1} onValueChange={(v: number[]) => setAt(v[0])} label={t('chat.time_title')}
            format={(v: number) => (line[v] ? new Date(line[v].at).toLocaleTimeString() : '')} />
          <Row gap={2}>
            <strong>{new Date(point.at).toLocaleString()}</strong>
            <TypographyMuted>{t(`chat.time_kind_${moment!.kind}`)}</TypographyMuted>
            <span class="vesper-time-label">{moment!.text}</span>
          </Row>
          {shown?.id !== point.id ? <Spinner size={16} />
            : shown.text ? <SplitDiff files={parseDiff(shown.text)} /> : <TypographyMuted>{t('chat.restore_nothing')}</TypographyMuted>}
        </Stack>
      )}
      <DialogFooter>
        <Spacer />
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        {entryId && <Button variant="outline" icon="split" disabled={busy} onClick={() => act(() => onBranch(entryId, point))}>{t('chat.time_branch')}</Button>}
        {point && <Button icon="history" disabled={busy || !shown?.text} onClick={() => act(() => onRestore(point))}>{t(moment?.kind === 'tool' || moment?.kind === 'restore' ? 'chat.time_restore_files' : 'chat.time_restore')}</Button>}
      </DialogFooter>
    </DialogContent>
  );
}

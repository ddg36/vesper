// Around the composer: what Pi holds in its queues, the big draft editor
// (Ctrl+G) and the session's tokens and pace.
import { useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../../i18n';
import { tokenUse, type Queue, type ToolRun, type Transcript } from '../../scripts/chat/transcript';

const seconds = (run: ToolRun) => (run.startedAt ? `${(((run.endedAt ?? Date.now()) - run.startedAt) / 1000).toFixed(1)} s` : '');

/** The tools Pi ran since this chat was opened, newest last: state, time, the detail on click. */
export function ToolActivity({ tools }: { tools: Record<string, ToolRun> }) {
  const [cleared, setCleared] = useState<Set<string>>(new Set());
  const runs = Object.entries(tools).filter(([id]) => !cleared.has(id)).slice(-12);
  if (!runs.length) return null;
  const copy = () => navigator.clipboard?.writeText(runs.map(([, r]) => `${r.name} ${JSON.stringify(r.args)} → ${r.status} ${seconds(r)}\n${r.output}`).join('\n\n'));
  return (
    <Row gap={1} scroll className="vesper-chat-activity" aria-label={t('chat.activity')}>
      {runs.map(([id, run]) => (
        <Popover key={id}>
          <PopoverTrigger>
            <Button size="sm" variant="ghost" className={`vesper-chat-activity-item is-${run.status}`} title={`${run.name} · ${seconds(run)}`}>
              {run.status === 'running' ? <Spinner size={11} /> : <Icon name={run.status === 'error' ? 'close' : 'check'} size={12} />}
              {run.name.replace(/^vesper_/, '')}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="vesper-composer-menu vesper-chat-activity-detail">
            <Stack gap={1}>
              <span>{run.name} · {t(`chat.activity_${run.status}`)} · {seconds(run)}</span>
              <CodeView lang="json" text={JSON.stringify(run.args, null, 2)} />
              {run.output && <CodeView lang="output" text={run.output} />}
            </Stack>
          </PopoverContent>
        </Popover>
      ))}
      <Button iconOnly size="sm" variant="ghost" icon="copy" title={t('chat.activity_copy')} onClick={copy} />
      <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chat.activity_clear')} onClick={() => setCleared(new Set(Object.keys(tools)))} />
    </Row>
  );
}

export function QueueList({ queue, onCancel, onTakeBack }: {
  queue?: Queue; onCancel: (kind: keyof Queue, index: number) => void; onTakeBack: () => void;
}) {
  const rows = [
    ...(queue?.steering ?? []).map((text, i) => ({ kind: 'steering' as const, text, i })),
    ...(queue?.followUp ?? []).map((text, i) => ({ kind: 'followUp' as const, text, i })),
  ];
  if (!rows.length) return null;
  return (
    <Stack gap={1} className="vesper-chat-queue">
      {rows.map(row => (
        <Row key={`${row.kind}${row.i}`} gap={1}>
          <Badge variant="outline">{t(`chat.queue.${row.kind}`)}</Badge>
          <span class="vesper-chat-queue-text" title={row.text}>{row.text}</span>
          <Button iconOnly size="sm" variant="ghost" icon="close" title={t('chat.queue.cancel')} onClick={() => onCancel(row.kind, row.i)} />
        </Row>
      ))}
      <Row><Button size="sm" variant="ghost" icon="edit" title={t('chat.queue.take_back_title')} onClick={onTakeBack}>{t('chat.queue.take_back')}</Button></Row>
    </Stack>
  );
}

export function DraftEditor({ draft, onDraft, onClose }: { draft: string; onDraft: (text: string) => void; onClose: () => void }) {
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-draft-editor">
      <DialogHeader><DialogTitle>{t('chat.draft_editor')}</DialogTitle></DialogHeader>
      <Textarea rows={20} value={draft} autoFocus onInput={(e: any) => onDraft(e.currentTarget.value)}
        onKeyDown={(e: KeyboardEvent) => { if (e.key === 'g' && e.ctrlKey) { e.preventDefault(); onClose(); } }} />
      <DialogFooter><Button variant="primary" onClick={onClose}>{t('common.accept')}</Button></DialogFooter>
    </DialogContent>
  );
}

const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/** Tokens this conversation spent, the context of the last answer, and the last turn's pace. */
export function TokenMeter({ transcript, contextWindow }: { transcript: Transcript; contextWindow?: number }) {
  const { total, context } = tokenUse(transcript.messages);
  const turn = transcript.lastTurn;
  const pace = turn && turn.ms > 0 && turn.output ? Math.round(turn.output / (turn.ms / 1000)) : 0;
  if (!total && !pace) return null;
  const percent = contextWindow && context ? Math.round((context / contextWindow) * 100) : null;
  return (
    <Row as="span" gap={1} className="vesper-composer-idle"
      title={t('chat.meter_title', { total, context, window: contextWindow ?? '?', pace })}>
      {short(total)}
      {percent !== null && <span class="vesper-composer-dim">{percent}%</span>}
      {pace > 0 && <span class="vesper-composer-dim">{t('chat.pace', { pace })}</span>}
    </Row>
  );
}

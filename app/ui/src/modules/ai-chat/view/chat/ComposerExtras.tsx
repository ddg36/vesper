// Around the composer: what Pi holds in its queues, the big draft editor
// (Ctrl+G) and the session's tokens and pace.
// Fixed: indicador herramientas activas y tiempo de turno
import { useEffect, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { toolIconName } from '/ui/components/basics/icon/toolIcon.ts';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { ToolTerminal } from './ToolCallView';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../../i18n';
import { tokenUse, type Queue, type ToolRun, type Transcript } from '../../scripts/chat/transcript';
import { toolConsole } from '../../scripts/chat/toolConsole';
import { formatElapsed } from '../../scripts/chat/piStatus';
import { toolTimeline, type ToolTimelineEntry } from '../../scripts/chat/toolTimeline.ts';

function RunDetail({ run }: { run: ToolRun }) {
 const terminal = toolConsole(run);
 if (terminal) return <ToolTerminal terminal={terminal} shell={run.name === 'bash'} />;
 return <><CodeView lang="json" text={JSON.stringify(run.args, null, 2)} />{run.output && <CodeView lang="output" text={run.output} />}</>;
}

/** A two-clock activity dock in the existing composer footer. The old
 *  two-row status strip above the text field wasted vertical space and
 *  duplicated PiStatusIndicator. Click once to inspect the whole tool log. */
export function ToolActivity({ transcript }: { transcript: Transcript }) {
 const [cleared, setCleared] = useState<Set<string>>(new Set());
 const [selected, setSelected] = useState<string | null>(null);
 const [open, setOpen] = useState(false);
 const [now, setNow] = useState(Date.now());
 const live = Object.values(transcript.tools).some(run => run.status === 'running');
 useEffect(() => {
   if (!transcript.busy && !live) return;
   const timer = window.setInterval(() => setNow(Date.now()), 250);
   return () => window.clearInterval(timer);
 }, [transcript.busy, live]);

 const timeline = toolTimeline(transcript, now);
 const runs = timeline.recent.filter(entry => !cleared.has(entry.id));
 const primary = timeline.primary;
 const latest = timeline.lastCompleted;
 const focus = selected ? runs.find(entry => entry.id === selected) : null;
 const turnMs = timeline.turnElapsedMs;
 const turnLabel = turnMs !== null ? formatElapsed(turnMs) : '—';
 const toolMs = primary?.durationMs ?? (!transcript.busy ? latest?.durationMs : null) ?? null;
 const toolTime = toolMs !== null ? formatToolMs(toolMs) : '—';
 const toolName = primary?.run.name ?? (!transcript.busy ? latest?.run.name : null);
 const toolLabel = toolName ? toolName.replace(/^vesper_/, '') : transcript.busy ? t('chat.thinking_live') : t('chat.activity_none');
 const title = `${t('chat.turn_time_title')}: ${turnLabel} · ${toolName ? `${toolLabel} ${t('chat.tool_time_title')}` : t('chat.activity_none')}: ${toolTime}`;
 if (!transcript.busy && !runs.length && turnMs === null) return null;
 const copy = () => {
   const data = runs.map(({ run, status, durationMs }) =>
     `${run.name} ${JSON.stringify(run.args)} → ${status} ${durationMs === null ? '—' : formatToolMs(durationMs)}\n${run.output}`).join('\n\n');
   void navigator.clipboard?.writeText(data).catch(() => {});
 };
 const clear = () => {
   setCleared(new Set(timeline.recent.map(entry => entry.id)));
   setSelected(null);
 };

 return <Popover open={open} onOpenChange={setOpen}>
   <PopoverTrigger>
     <Button type="button" size="sm" variant="ghost" className={`vesper-activity-dock${primary ? ' is-running' : ''}`}
       aria-label={`${t('chat.activity_open')}. ${title}`} title={`${title} · ${t('chat.activity_open')}`}>
       <span className="vesper-activity-clock" title={t('chat.turn_time_title')}>
         <Icon name="clock" size={12} />
         <span className="vesper-activity-timing">{turnLabel}</span>
       </span>
       <span className="vesper-activity-separator" aria-hidden="true" />
       <span className="vesper-activity-clock is-tool" title={`${t('chat.tool_time_title')}: ${toolLabel}`}>
         <Icon name={toolIconName(toolName ?? '')} size={14} class="vesper-activity-tool-icon" />
         {primary && <Spinner size={10} />}
         <span className="vesper-activity-tool-name" aria-hidden="true">{toolLabel}</span>
         <span className="vesper-activity-timing">{toolTime}</span>
         {timeline.active.length > 1 && <span className="vesper-activity-more">+{timeline.active.length - 1}</span>}
       </span>
     </Button>
   </PopoverTrigger>
   <PopoverContent align="end" className="vesper-activity-popover">
     <Stack gap={2}>
       <Row gap={2} align="center" justify="between" className="vesper-activity-popover-title">
         <strong>{t('chat.activity_open')}</strong>
         <Row gap={1}>
           <Button iconOnly size="xs" variant="ghost" icon="copy" disabled={!runs.length}
             title={t('chat.activity_copy')} aria-label={t('chat.activity_copy')} onClick={copy} />
           <Button iconOnly size="xs" variant="ghost" icon="trash" disabled={!runs.length}
             title={t('chat.activity_clear')} aria-label={t('chat.activity_clear')} onClick={clear} />
         </Row>
       </Row>
       <Row gap={2} align="center" className="vesper-activity-popover-times">
         <span><Icon name="clock" size={12} /> {t('chat.activity_turn')} <strong>{turnLabel}</strong></span>
         <span><Icon name="wrench" size={12} /> {t('chat.activity_tool')} <strong>{toolTime}</strong></span>
       </Row>
       <div className="vesper-activity-run-list" role="list" aria-label={t('chat.activity')}>
         {runs.length ? runs.slice().reverse().map(entry => (
           <ActivityHistoryRow key={entry.id} entry={entry}
             selected={selected === entry.id} onSelect={() => setSelected(selected === entry.id ? null : entry.id)} />
         )) : <span className="vesper-activity-empty">{t('chat.activity_none')}</span>}
       </div>
       {focus && <Stack gap={1} className="vesper-activity-detail">
         <Row gap={1} align="center" justify="between">
           <strong>{focus.run.name.replace(/^vesper_/, '')}</strong>
           <span>{focus.durationMs === null ? t('chat.activity_time_unknown') : formatToolMs(focus.durationMs)}</span>
         </Row>
         <RunDetail run={focus.run} />
       </Stack>}
       {timeline.recent.length >= 60 && <span className="vesper-activity-footnote">{t('chat.activity_recent_limit')}</span>}
     </Stack>
   </PopoverContent>
 </Popover>;
}

const formatToolMs = (ms: number) => ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : formatElapsed(ms);

function ActivityHistoryRow({ entry, selected, onSelect }: {
  entry: ToolTimelineEntry; selected: boolean; onSelect: () => void;
}) {
 const duration = entry.durationMs;
 const status = entry.status;
 return <div role="listitem">
   <Button size="sm" variant={selected ? 'secondary' : 'ghost'}
     className={`vesper-activity-history-row is-${status}`}
     onClick={onSelect} aria-expanded={selected} title={entry.run.name}>
     {status === 'running' ? <Spinner size={12} />
       : <Icon name={status === 'error' ? 'warning' : status === 'unknown' ? 'info' : 'check'} size={12} />}
     <Icon name={toolIconName(entry.run.name)} size={15} class="vesper-activity-tool-icon" />
     <span className="vesper-activity-history-name">{entry.run.name.replace(/^vesper_/, '')}</span>
     <span className="vesper-activity-history-duration" title={duration === null ? t('chat.activity_time_unknown') : undefined}>
       {duration === null ? '—' : formatToolMs(duration)}
     </span>
     <Icon name={selected ? 'chevron-up' : 'chevron-down'} size={12} />
   </Button>
 </div>;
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

export const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

export function TokenMeter({ transcript, contextWindow }: { transcript: Transcript; contextWindow?: number }) {
 const { total, context } = tokenUse(transcript.messages);
 const turn = transcript.lastTurn;
 const pace = turn && turn.ms > 0 && turn.output? Math.round(turn.output / (turn.ms / 1000)) : 0;
 if (!context &&!total &&!pace) return null;
 const display = context || total;
 const percent = contextWindow && context? Math.round((context / contextWindow) * 100) : null;
 const over = percent!== null && percent > 95;
 return (
 <Row as="span" gap={1} align="center" className={`vesper-composer-idle${over? ' is-over': ''}`}
 title={t('chat.meter_title', { total, context, window: contextWindow?? '?', pace })}>
 <span class="vesper-compact-only-icon" aria-hidden="true"><Icon name="chart" size={15} /></span>
 <span class="vesper-compact-label">{short(display)}
   {percent!== null && <span class={`vesper-composer-dim${over? ' is-over': ''}`}> {percent}%</span>}
   {pace > 0 && <span class="vesper-composer-dim"> {t('chat.pace', { pace })}</span>}
 </span>
 </Row>
 );
}

// Indicador dedicado de herramientas activas + tiempo, para usar sobre el transcript o en header
export function ActiveToolsIndicator({ transcript }: { transcript: Transcript }) {
 const [now, setNow] = useState(Date.now());
 useEffect(() => {
 if (!transcript.busy) return;
 const id = setInterval(() => setNow(Date.now()), 1000);
 return () => clearInterval(id);
 }, [transcript.busy, transcript.startedAt]);
 const active = Object.values(transcript.tools).filter(t => t.status === 'running');
 if (!transcript.busy && active.length === 0) return null;
 const elapsed = transcript.startedAt ? formatElapsed(now - transcript.startedAt) : null;
 return (
 <Row gap={1} wrap className="vesper-active-tools" aria-live="polite">
 {elapsed && (
 <Row as="span" gap={1} className="vesper-active-tools-elapsed">
 <Icon name="clock" size={12} /> {elapsed}
        </Row>
 )}
 {active.map(r => (
 <Badge key={r.name} variant="outline" className="vesper-active-tools-item is-running">
 <Spinner size={10} /> <Icon name={toolIconName(r.name)} size={12} /> {r.name.replace(/^vesper_/, '')}
 </Badge>
 ))}
 </Row>
 );
}

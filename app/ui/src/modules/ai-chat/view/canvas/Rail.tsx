// The rail beside the code: the agent's suggestions (suggest mode: each
// change taken ✓ or left ✕ with a reason that goes back to it) and its
// margin notes (applied as an anchored instruction, or ignored), plus a
// critique by another model. Hovering a card lights its lines.
import { useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { t } from '../../../../i18n';
import { type Lines, linesLabel } from '../../scripts/canvas/files';
import { changesOf, diffText } from '../../scripts/canvas/suggest';

export interface Note {
  id: string;
  path: string;
  lines: Lines;
  text: string;
  /** Who wrote it: Pi, or the model that critiqued. */
  by: string;
  kind?: 'suggestion' | 'critique';
}

function Change({ lines, diff, onTake, onLeave, onHover }: {
  lines: Lines; diff: string; onTake: () => void; onLeave: (reason: string) => void; onHover: (lines: Lines | null) => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <div class="vesper-canvas-card" onMouseEnter={() => onHover(lines)} onMouseLeave={() => onHover(null)}>
      <Row gap={1}>
        <Badge variant="outline" className="vesper-canvas-card-where">{t('canvas.lines', { lines: linesLabel(lines) })}</Badge>
        <Spacer />
        {!leaving && <Button size="sm" variant="ghost" icon="close" onClick={() => setLeaving(true)}>{t('canvas.leave')}</Button>}
        {!leaving && <Button size="sm" icon="check" onClick={onTake}>{t('canvas.take')}</Button>}
      </Row>
      <CodeView lang="diff" text={diff} copyLabel={t('chat.code_copy')} copiedLabel={t('chat.code_copied')} />
      {leaving && (
        <Row gap={1}>
          <Input value={reason} placeholder={t('canvas.leave_why')} aria-label={t('canvas.leave_why')} className="vesper-canvas-grow"
            onInput={(e: Event) => setReason((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') onLeave(reason.trim()); if (e.key === 'Escape') setLeaving(false); }} />
          <Button size="sm" variant="ghost" onClick={() => setLeaving(false)}>{t('canvas.cancel')}</Button>
          <Button size="sm" variant="danger" icon="close" onClick={() => onLeave(reason.trim())}>{t('canvas.leave')}</Button>
        </Row>
      )}
    </div>
  );
}

export function Rail({ current, proposal, proposalNote, notes, critiquing = false, tab, onTab, onTake, onLeave, onTakeAll, onLeaveAll, onApplyNote, onIgnoreNote, onCritique, onHover }: {
  /** The active file now, and the agent's proposal for it (suggest mode). */
  current: string; proposal: string | null; proposalNote?: string;
  notes: Note[]; critiquing?: boolean;
  tab: 'suggestions' | 'notes'; onTab: (tab: 'suggestions' | 'notes') => void;
  onTake: (index: number) => void; onLeave: (index: number, reason: string) => void; onTakeAll: () => void; onLeaveAll: () => void;
  onApplyNote: (note: Note) => void; onIgnoreNote: (note: Note) => void; onCritique?: () => void;
  onHover: (lines: Lines | null) => void;
}) {
  const changes = proposal === null ? [] : changesOf(current, proposal);
  return (
    <Stack gap={0} className="vesper-canvas-rail">
      <Tabs value={tab} onValueChange={onTab}>
        <TabsList className="vesper-canvas-tabs">
          <TabsTrigger value="suggestions" icon="bulb"><span>{t('canvas.suggestions')}</span>{changes.length > 0 && <Badge variant="secondary">{changes.length}</Badge>}</TabsTrigger>
          <TabsTrigger value="notes" icon="note"><span>{t('canvas.notes')}</span>{notes.length > 0 && <Badge variant="secondary">{notes.length}</Badge>}</TabsTrigger>
        </TabsList>
      </Tabs>
      <Stack gap={2} className="vesper-canvas-rail-body" overflow="scroll-y">
        {tab === 'suggestions' && (changes.length ? (
          <>
            {proposalNote && <p class="vesper-canvas-rail-note"><Icon name="bulb" size={13} />{proposalNote}</p>}
            <Row gap={1}>
              <span class="vesper-canvas-muted">{t('canvas.changes_waiting', { n: changes.length })}</span>
              <Spacer />
              <Button size="sm" variant="ghost" onClick={onLeaveAll}>{t('canvas.leave_all')}</Button>
              <Button size="sm" variant="outline" icon="check" onClick={onTakeAll}>{t('canvas.take_all')}</Button>
            </Row>
            {changes.map(c => (
              <Change key={`${c.index}:${c.from}:${c.added.join('\n')}`} lines={{ from: c.from, to: Math.max(c.from, c.to) }} diff={diffText(c)}
                onTake={() => onTake(c.index)} onLeave={reason => onLeave(c.index, reason)} onHover={onHover} />
            ))}
          </>
        ) : <p class="vesper-canvas-muted">{t('canvas.no_suggestions')}</p>)}

        {tab === 'notes' && (
          <>
            <Row gap={1}>
              <span class="vesper-canvas-muted">{t('canvas.notes_about')}</span>
              <Spacer />
              {onCritique && (
                <Button size="sm" variant="outline" icon={critiquing ? undefined : 'sparkles'} disabled={critiquing} onClick={onCritique}>
                  {critiquing && <Spinner size={12} />}{t(critiquing ? 'canvas.critiquing' : 'canvas.critique')}
                </Button>
              )}
            </Row>
            {notes.length ? notes.map(note => (
              <div key={note.id} class={`vesper-canvas-card is-note${note.kind === 'critique' ? ' is-critique' : ''}`}
                onMouseEnter={() => onHover(note.lines)} onMouseLeave={() => onHover(null)}>
                <Row gap={1}>
                  <Icon name={note.kind === 'critique' ? 'bot' : 'spark'} size={13} />
                  <strong class="vesper-canvas-card-by">{note.by}</strong>
                  <Badge variant="outline" className="vesper-canvas-card-where">{t('canvas.lines', { lines: linesLabel(note.lines) })}</Badge>
                </Row>
                <p>{note.text}</p>
                <Row gap={1}>
                  <Spacer />
                  <Button size="sm" variant="ghost" onClick={() => onIgnoreNote(note)}>{t('canvas.ignore')}</Button>
                  <Button size="sm" variant="outline" icon="wand" onClick={() => onApplyNote(note)}>{t('canvas.apply')}</Button>
                </Row>
              </div>
            )) : <p class="vesper-canvas-muted">{t('canvas.no_notes')}</p>}
          </>
        )}
      </Stack>
    </Stack>
  );
}

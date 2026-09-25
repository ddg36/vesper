// Productivity tab: a task board (open / doing / done), the pages captured
// from the browser (read one, make a task of it) and clips kept for later.
// Pi and the web AIs work on the same things with the tasks.* / captures.* /
// clips.* tools.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Empty, EmptyHeader, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Grid, Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyLink, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import { useProductivity, type Capture, type Priority, type Status, type Task } from '../scripts/productivity';
import './productivity.css';

const COLUMNS: Status[] = ['open', 'doing', 'done'];
const PRIORITY_BADGE: Record<Priority, string> = { high: 'destructive', normal: 'secondary', low: 'outline' };

function TaskCard({ task, p }: { task: Task; p: ReturnType<typeof useProductivity> }) {
  const at = COLUMNS.indexOf(task.status);
  return (
    <Card size="sm" className="vesper-prod-task">
      <CardContent>
        <Stack gap={1}>
          <Row gap={1} wrap>
            <strong class="vesper-prod-task-title">{task.title}</strong>
            <Badge variant={PRIORITY_BADGE[task.priority]}>{t(`productivity.priority.${task.priority}`)}</Badge>
          </Row>
          {task.description && <TypographyMuted>{task.description}</TypographyMuted>}
          {task.url && <TypographyLink href={task.url}>{task.url}</TypographyLink>}
          <Row gap={0}>
            <Button iconOnly size="sm" variant="ghost" icon="chevron-up" className="vesper-prod-left" disabled={at === 0} title={t('productivity.move_back')} onClick={() => p.setTask(task.id, { status: COLUMNS[at - 1] })} />
            <Button iconOnly size="sm" variant="ghost" icon="chevron-down" className="vesper-prod-right" disabled={at === COLUMNS.length - 1} title={t('productivity.move_on')} onClick={() => p.setTask(task.id, { status: COLUMNS[at + 1] })} />
            <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('productivity.remove')} onClick={() => p.removeTask(task.id)} />
          </Row>
        </Stack>
      </CardContent>
    </Card>
  );
}

function Board({ p }: { p: ReturnType<typeof useProductivity> }) {
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<Priority>('normal');
  return (
    <Stack gap={3}>
      <Row as="form" gap={2} wrap onSubmit={(e: Event) => { e.preventDefault(); p.addTask(title.trim(), priority).then(() => setTitle('')); }}>
        <Input value={title} placeholder={t('productivity.new_task')} aria-label={t('productivity.new_task')} onInput={(e: any) => setTitle(e.currentTarget.value)} />
        <NativeSelect value={priority} aria-label={t('productivity.priority.title')} onChange={(e: any) => setPriority(e.currentTarget.value)}>
          {(['high', 'normal', 'low'] as Priority[]).map(x => <option key={x} value={x}>{t(`productivity.priority.${x}`)}</option>)}
        </NativeSelect>
        <Button type="submit" icon="plus" disabled={!title.trim()}>{t('productivity.add')}</Button>
      </Row>
      <Grid gap={3} min="240px">
        {COLUMNS.map(status => {
          const list = p.tasks.filter(x => x.status === status);
          return (
            <Stack key={status} gap={2} className="vesper-prod-column">
              <Row gap={1}><strong>{t(`productivity.status.${status}`)}</strong><Badge variant="outline">{list.length}</Badge></Row>
              {list.map(task => <TaskCard key={task.id} task={task} p={p} />)}
            </Stack>
          );
        })}
      </Grid>
    </Stack>
  );
}

function Reader({ capture, p, onClose }: { capture: Capture; p: ReturnType<typeof useProductivity>; onClose: () => void }) {
  const [full, setFull] = useState<{ content: string; selection: string } | null>(null);
  useEffect(() => { p.readCapture(capture.id).then(setFull, () => setFull({ content: '', selection: '' })); }, [capture.id]);
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-prod-reader">
      <DialogHeader><DialogTitle>{capture.title || capture.url || t('productivity.untitled')}</DialogTitle></DialogHeader>
      {capture.url && <TypographyLink href={capture.url}>{capture.url}</TypographyLink>}
      {full?.selection && <blockquote class="vesper-prod-selection">{full.selection}</blockquote>}
      <div class="vesper-prod-text">{full?.content ?? '…'}</div>
      <DialogFooter>
        <Button icon="plus" onClick={() => p.addTask(capture.title || t('productivity.untitled'), 'normal', '', capture.url ?? undefined).then(onClose)}>{t('productivity.task_from')}</Button>
      </DialogFooter>
    </DialogContent>
  );
}

function Captures({ p }: { p: ReturnType<typeof useProductivity> }) {
  const [reading, setReading] = useState<Capture | null>(null);
  const [note, setNote] = useState({ title: '', content: '' });
  return (
    <Stack gap={3}>
      <TypographyMuted>{t('productivity.captures_intro')}</TypographyMuted>
      {p.captures.length === 0 && <Empty><EmptyHeader><EmptyTitle>{t('productivity.no_captures')}</EmptyTitle></EmptyHeader></Empty>}
      {p.captures.map(c => (
        <Item key={c.id} onClick={() => setReading(c)} title={c.url ?? ''}>
          <ItemMedia icon={c.kind === 'youtube' ? 'play' : c.kind === 'note' ? 'note' : 'globe'} />
          <ItemContent>
            <ItemTitle>{c.title || c.url || t('productivity.untitled')}</ItemTitle>
            <ItemDescription>{new Date(c.created_at).toLocaleString()} · {t('productivity.chars', { count: c.chars })}</ItemDescription>
          </ItemContent>
          <ItemActions><Button iconOnly size="sm" variant="ghost" icon="trash" title={t('productivity.remove')} onClick={(e: Event) => { e.stopPropagation(); p.removeCapture(c.id); }} /></ItemActions>
        </Item>
      ))}
      <Card size="sm">
        <CardHeader><CardTitle>{t('productivity.new_note')}</CardTitle></CardHeader>
        <CardContent><Stack gap={2}>
          <Input value={note.title} placeholder={t('productivity.note_title')} aria-label={t('productivity.note_title')} onInput={(e: any) => setNote({ ...note, title: e.currentTarget.value })} />
          <Textarea rows={3} value={note.content} aria-label={t('productivity.new_note')} onInput={(e: any) => setNote({ ...note, content: e.currentTarget.value })} />
          <Row><Button icon="plus" disabled={!note.content.trim()} onClick={() => p.addNote(note.title, note.content).then(() => setNote({ title: '', content: '' }))}>{t('productivity.add')}</Button></Row>
        </Stack></CardContent>
      </Card>
      {reading && <Reader capture={reading} p={p} onClose={() => setReading(null)} />}
    </Stack>
  );
}

function Clips({ p }: { p: ReturnType<typeof useProductivity> }) {
  const [text, setText] = useState('');
  const [tags, setTags] = useState('');
  return (
    <Stack gap={3}>
      <Stack gap={2}>
        <Textarea rows={3} value={text} placeholder={t('productivity.new_clip')} aria-label={t('productivity.new_clip')} onInput={(e: any) => setText(e.currentTarget.value)} />
        <Row gap={2} wrap>
          <Input value={tags} placeholder={t('productivity.tags')} aria-label={t('productivity.tags')} onInput={(e: any) => setTags(e.currentTarget.value)} />
          <Button icon="plus" disabled={!text.trim()} onClick={() => p.addClip(text, tags.split(/[\s,]+/).filter(Boolean)).then(() => { setText(''); setTags(''); })}>{t('productivity.add')}</Button>
        </Row>
      </Stack>
      {p.clips.map(c => (
        <Card key={c.id} size="sm">
          <CardContent><Stack gap={1}>
            <div class="vesper-prod-text">{c.content}</div>
            <Row gap={1} wrap>
              {c.tags.map(tag => <Badge key={tag} variant="outline">{tag}</Badge>)}
              {c.url && <TypographyLink href={c.url}>{c.url}</TypographyLink>}
              <Button iconOnly size="sm" variant="ghost" icon="copy" title={t('chat.copy')} onClick={() => navigator.clipboard?.writeText(c.content)} />
              <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('productivity.remove')} onClick={() => p.removeClip(c.id)} />
            </Row>
          </Stack></CardContent>
        </Card>
      ))}
    </Stack>
  );
}

export function Productivity() {
  const p = useProductivity();
  return (
    <Stack gap={3} className="vesper-prod">
      {p.error && <Alert tone="err" icon="warning" onDismiss={() => p.setError(null)}>{errorText(p.error)}</Alert>}
      <Tabs defaultValue="tasks">
        <TabsList>
          <TabsTrigger value="tasks">{t('productivity.tasks')}</TabsTrigger>
          <TabsTrigger value="captures">{t('productivity.captures')}</TabsTrigger>
          <TabsTrigger value="clips">{t('productivity.clips')}</TabsTrigger>
        </TabsList>
        <TabsContent value="tasks"><Board p={p} /></TabsContent>
        <TabsContent value="captures"><Captures p={p} /></TabsContent>
        <TabsContent value="clips"><Clips p={p} /></TabsContent>
      </Tabs>
    </Stack>
  );
}

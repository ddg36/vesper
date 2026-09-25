// Home tab: one search over everything (chats, Pi sessions, notes, wiki),
// then the person's links, reminders and launchers.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Grid, Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyLink, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';
import { navigate } from '../../../navigate';
import { useHome, useSearch, type Launcher } from '../scripts/home';
import './home.css';

function Search() {
  const [query, setQuery] = useState('');
  const found = useSearch(query);
  const openSession = (file: string) => api<{ id: string }>('/ai-chat/pi-sessions/open', { file }).then(chat => navigate({ view: 'ai-chat', id: chat.id }));
  const empty = found && !found.chats.length && !found.sessions.length && !found.notes.length && !found.wiki.length;
  return (
    <Stack gap={2}>
      <Input type="search" autoFocus className="vesper-home-search" value={query} placeholder={t('home.search')} aria-label={t('home.search')}
        onInput={(e: any) => setQuery(e.currentTarget.value)} />
      {empty && <TypographyMuted>{t('home.no_hits')}</TypographyMuted>}
      {found && (
        <Grid gap={3} min="260px">
          {found.chats.length + found.sessions.length > 0 && (
            <ItemGroup label={t('home.found_chats')}>
              {found.chats.map(c => (
                <Item key={c.id} onClick={() => navigate({ view: 'ai-chat', id: c.id })}><ItemMedia icon="bot" /><ItemContent><ItemTitle>{c.title}</ItemTitle></ItemContent></Item>
              ))}
              {found.sessions.map((s, i) => (
                <Item key={`${s.file}${i}`} onClick={() => openSession(s.file)} title={s.cwd}>
                  <ItemMedia icon="history" /><ItemContent><ItemTitle>{s.snippet}</ItemTitle><ItemDescription>{s.cwd}</ItemDescription></ItemContent>
                </Item>
              ))}
            </ItemGroup>
          )}
          {found.notes.length > 0 && (
            <ItemGroup label={t('home.found_notes')}>
              {found.notes.map((n, i) => (
                <Item key={i} onClick={() => navigate({ view: 'scratchpad', id: n.note_id })}>
                  <ItemMedia icon="note" /><ItemContent><ItemTitle>{n.note_title || t('scratchpad.untitled')}</ItemTitle><ItemDescription>{n.snippet}</ItemDescription></ItemContent>
                </Item>
              ))}
            </ItemGroup>
          )}
          {found.wiki.length > 0 && (
            <ItemGroup label={t('home.found_wiki')}>
              {found.wiki.map((w, i) => (
                <Item key={i} onClick={() => navigate({ view: 'wiki', id: w.path })}>
                  <ItemMedia icon="book" /><ItemContent><ItemTitle>{w.path}</ItemTitle>{w.text && <ItemDescription>{w.text}</ItemDescription>}</ItemContent>
                </Item>
              ))}
            </ItemGroup>
          )}
        </Grid>
      )}
    </Stack>
  );
}

const localInput = (ms: number | null) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');

function LauncherLog({ launcher, home, onClose }: { launcher: Launcher; home: ReturnType<typeof useHome>; onClose: () => void }) {
  const [log, setLog] = useState<string | null>(null);
  useEffect(() => { home.log(launcher.id).then(d => setLog(d.log || t('home.log_empty')), () => setLog('')); }, [launcher.id]);
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-home-log">
      <DialogHeader><DialogTitle>{launcher.name}</DialogTitle></DialogHeader>
      <CodeView lang="output" text={log ?? '…'} />
    </DialogContent>
  );
}

export function Home() {
  const home = useHome();
  const [link, setLink] = useState({ title: '', url: '' });
  const [reminder, setReminder] = useState({ text: '', due: '' });
  const [launcher, setLauncher] = useState({ name: '', command: '', args: '', cwd: '', url: '' });
  const [logOf, setLogOf] = useState<Launcher | null>(null);
  const d = home.data;
  return (
    <Stack gap={4} className="vesper-home">
      <Search />
      {home.error && <Alert tone="err" icon="warning" onDismiss={() => home.setError(null)}>{errorText(home.error)}</Alert>}
      {d && (
        <Grid gap={4} min="300px">
          <Card>
            <CardHeader><CardTitle>{t('home.links')}</CardTitle></CardHeader>
            <CardContent><Stack gap={2}>
              {d.links.map(l => (
                <Row key={l.id} gap={2}>
                  <TypographyLink href={l.url}>{l.title}</TypographyLink>
                  <Button iconOnly size="sm" variant="ghost" icon="close" title={t('home.remove')} onClick={() => home.removeLink(l.id)} />
                </Row>
              ))}
              <Row as="form" gap={2} wrap onSubmit={(e: Event) => { e.preventDefault(); home.addLink(link.title, link.url).then(() => setLink({ title: '', url: '' })); }}>
                <Input value={link.title} placeholder={t('home.link_title')} aria-label={t('home.link_title')} onInput={(e: any) => setLink({ ...link, title: e.currentTarget.value })} />
                <Input value={link.url} placeholder="https://…" aria-label="URL" onInput={(e: any) => setLink({ ...link, url: e.currentTarget.value })} />
                <Button type="submit" iconOnly icon="plus" title={t('home.add')} disabled={!link.title.trim() || !link.url.trim()} />
              </Row>
            </Stack></CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t('home.reminders')}</CardTitle></CardHeader>
            <CardContent><Stack gap={2}>
              {d.reminders.map(r => (
                <Row key={r.id} gap={2} className={r.done ? 'vesper-home-done' : ''}>
                  <Checkbox checked={r.done} onCheckedChange={(v: boolean) => home.setReminder(r.id, { done: v })} aria-label={r.text} />
                  <Stack gap={0} grow>
                    <span>{r.text}</span>
                    {r.due_at && <TypographyMuted>{new Date(r.due_at).toLocaleString()}{!r.done && r.due_at < Date.now() && <Badge variant="destructive">{t('home.due')}</Badge>}</TypographyMuted>}
                  </Stack>
                  <Button iconOnly size="sm" variant="ghost" icon="close" title={t('home.remove')} onClick={() => home.removeReminder(r.id)} />
                </Row>
              ))}
              <Row as="form" gap={2} wrap onSubmit={(e: Event) => { e.preventDefault(); home.addReminder(reminder.text, reminder.due ? new Date(reminder.due).getTime() : null).then(() => setReminder({ text: '', due: '' })); }}>
                <Input value={reminder.text} placeholder={t('home.reminder_text')} aria-label={t('home.reminder_text')} onInput={(e: any) => setReminder({ ...reminder, text: e.currentTarget.value })} />
                <Input type="datetime-local" value={reminder.due} min={localInput(Date.now())} aria-label={t('home.reminder_due')} onInput={(e: any) => setReminder({ ...reminder, due: e.currentTarget.value })} />
                <Button type="submit" iconOnly icon="plus" title={t('home.add')} disabled={!reminder.text.trim()} />
              </Row>
            </Stack></CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t('home.launchers')}</CardTitle></CardHeader>
            <CardContent><Stack gap={2}>
              <TypographyMuted>{t('home.launchers_intro')}</TypographyMuted>
              {d.launchers.map(l => (
                <Item key={l.id}>
                  <ItemContent>
                    <ItemTitle>{l.name} {l.running && <Badge variant="green">{t('home.running')}</Badge>}</ItemTitle>
                    <ItemDescription><code>{[l.command, ...l.args].join(' ')}</code></ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    {l.running
                      ? <Button iconOnly size="sm" icon="stop" title={t('home.stop')} onClick={() => home.stop(l.id)} />
                      : <Button iconOnly size="sm" icon="play" title={t('home.start')} onClick={() => home.start(l.id)} />}
                    {l.running && l.url && <Button iconOnly size="sm" variant="ghost" icon="globe" title={l.url} onClick={() => window.open(l.url!, '_blank', 'noopener')} />}
                    <Button iconOnly size="sm" variant="ghost" icon="file-text" title={t('home.log')} onClick={() => setLogOf(l)} />
                    <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('home.remove')} onClick={() => home.removeLauncher(l.id)} />
                  </ItemActions>
                </Item>
              ))}
              <Stack as="form" gap={2} onSubmit={(e: Event) => {
                e.preventDefault();
                home.addLauncher({ name: launcher.name, command: launcher.command, args: launcher.args.split(/\s+/).filter(Boolean), cwd: launcher.cwd || undefined, url: launcher.url || undefined })
                  .then(() => setLauncher({ name: '', command: '', args: '', cwd: '', url: '' }), (err: any) => home.setError(err.code ?? String(err)));
              }}>
                <Row gap={2} wrap>
                  <Input value={launcher.name} placeholder={t('home.launcher_name')} aria-label={t('home.launcher_name')} onInput={(e: any) => setLauncher({ ...launcher, name: e.currentTarget.value })} />
                  <Input value={launcher.command} placeholder={t('home.launcher_command')} aria-label={t('home.launcher_command')} onInput={(e: any) => setLauncher({ ...launcher, command: e.currentTarget.value })} />
                </Row>
                <Input value={launcher.args} placeholder={t('home.launcher_args')} aria-label={t('home.launcher_args')} onInput={(e: any) => setLauncher({ ...launcher, args: e.currentTarget.value })} />
                <Row gap={2} wrap>
                  <Input value={launcher.cwd} placeholder={t('home.launcher_cwd')} aria-label={t('home.launcher_cwd')} onInput={(e: any) => setLauncher({ ...launcher, cwd: e.currentTarget.value })} />
                  <Input value={launcher.url} placeholder={t('home.launcher_url')} aria-label={t('home.launcher_url')} onInput={(e: any) => setLauncher({ ...launcher, url: e.currentTarget.value })} />
                </Row>
                <Row><Button type="submit" icon="plus" disabled={!launcher.name.trim() || !launcher.command.trim()}>{t('home.add_launcher')}</Button></Row>
              </Stack>
            </Stack></CardContent>
          </Card>
        </Grid>
      )}
      {logOf && <LauncherLog launcher={logOf} home={home} onClose={() => setLogOf(null)} />}
    </Stack>
  );
}

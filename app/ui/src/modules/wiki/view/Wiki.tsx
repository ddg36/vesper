// Wiki tab: markdown files of the person's workspace (`<workspace>/wiki`),
// a folder tree on the left, the open file on the right — written or read
// (the reader: rendered markdown). Pi works on the same files with its tools.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from '/ui/components/basics/sidebar/Sidebar.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onNavigate, takeLink } from '../../../navigate';
import { errorText, t } from '../../../i18n';
import { useWiki, useWikiFile, type Entry } from '../scripts/wiki';
import './wiki.css';

type Ask = { title: string; value: string; onDone: (value: string) => Promise<unknown> };

function NameDialog({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const [value, setValue] = useState(ask.value);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogContent open onOpenChange={onClose}>
      <form onSubmit={e => { e.preventDefault(); ask.onDone(value.trim()).then(onClose, (err: any) => setError(err.code ?? String(err))); }}>
        <DialogHeader><DialogTitle>{ask.title}</DialogTitle></DialogHeader>
        {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
        <Input autoFocus maxLength={200} value={value} onInput={(e: any) => setValue(e.currentTarget.value)} />
        <DialogFooter>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={!value.trim()}>{t('common.save')}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function Tree({ entries, depth, open, toggle, current, pick }: {
  entries: Entry[]; depth: number; open: Set<string>; toggle: (p: string) => void; current: string | null; pick: (e: Entry) => void;
}) {
  return (
    <>
      {entries.map(entry => (
        <SidebarMenuItem key={entry.path}>
          <SidebarMenuButton icon={entry.dir ? 'folder' : 'file-text'} active={entry.path === current} title={entry.path}
            onClick={() => (entry.dir ? toggle(entry.path) : pick(entry))}>
            <span style={{ paddingLeft: `${depth * 12}px` }}>{entry.name}</span>
          </SidebarMenuButton>
          {entry.dir && open.has(entry.path) && entry.children && (
            <SidebarMenu><Tree entries={entry.children} depth={depth + 1} open={open} toggle={toggle} current={current} pick={pick} /></SidebarMenu>
          )}
        </SidebarMenuItem>
      ))}
    </>
  );
}

function Editor({ path, onRename, onDelete }: { path: string; onRename: () => void; onDelete: () => void }) {
  const file = useWikiFile(path);
  const [reading, setReading] = useState(true);
  return (
    <Stack gap={2} className="vesper-wiki-file">
      <Row gap={1} wrap className="vesper-wiki-bar">
        <span class="vesper-wiki-path" title={path}>{path}</span>
        {file.dirty && <TypographyMuted>{t('wiki.unsaved')}</TypographyMuted>}
        <Spacer />
        <Toggle pressed={reading} onPressedChange={setReading} title={t('wiki.read')} aria-label={t('wiki.read')}><Icon name="eye" size={16} /></Toggle>
        <Button iconOnly variant="ghost" icon="edit" title={t('wiki.rename')} onClick={onRename} />
        <Button iconOnly variant="ghost" icon="trash" title={t('wiki.delete')} onClick={onDelete} />
      </Row>
      {file.error && <Alert tone="err" icon="warning">{errorText(file.error)}</Alert>}
      {file.conflict && (
        <Alert tone="err" icon="warning">
          {t('wiki.conflict')}
          <Row gap={2} wrap>
            <Button size="sm" onClick={file.takeTheirs}>{t('wiki.take_theirs')}</Button>
            <Button size="sm" variant="primary" onClick={file.keepMine}>{t('wiki.keep_mine')}</Button>
          </Row>
        </Alert>
      )}
      {file.loaded && (reading
        ? <Stack as="div" gap={0} grow className="vesper-wiki-reader" onDblClick={() => setReading(false)}><Markdown text={file.text || ' '} /></Stack>
        : <Stack gap={0} grow minH={240} className="vesper-wiki-text-wrap"><Textarea value={file.text} aria-label={path} autoFocus onInput={(e: any) => file.edit(e.currentTarget.value)} /></Stack>)}
    </Stack>
  );
}

const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
const inFolder = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

function WikiNewFileAction({ onCreate }: { onCreate: () => void }) {
  const { collapsed } = useSidebar();
  return collapsed
    ? <Button iconOnly variant="primary" icon="plus" title={t('wiki.new_file')} onClick={onCreate} />
    : <Button variant="primary" icon="plus" onClick={onCreate}>{t('wiki.new_file')}</Button>;
}

export function Wiki() {
  const wiki = useWiki();
  const [current, setCurrent] = useState<string | null>(() => takeLink('wiki')?.id ?? null);
  // A link from another tab (Home's search) opens its page.
  useEffect(() => onNavigate(link => { if (link.view === 'wiki' && link.id) setCurrent(takeLink('wiki')?.id ?? link.id); }), []);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{ path: string; line: number; text: string }[] | null>(null);
  const toggle = (path: string) => setOpen(s => { const n = new Set(s); n.has(path) ? n.delete(path) : n.add(path); return n; });
  const folder = current ? parentOf(current) : '';
  const search = (q: string) => {
    setQuery(q);
    if (q.trim().length < 2) return setHits(null);
    api<typeof hits>(`/wiki/search?q=${encodeURIComponent(q.trim())}`).then(setHits, () => setHits([]));
  };
  const newFile = () => setAsk({ title: t('wiki.new_file'), value: '', onDone: name => {
    const path = inFolder(folder, /\.(md|markdown|txt)$/i.test(name) ? name : `${name}.md`);
    return wiki.create(path, `# ${name.replace(/\.(md|markdown|txt)$/i, '')}\n\n`).then(() => setCurrent(path));
  } });
  const newFolder = () => setAsk({ title: t('wiki.new_folder'), value: '', onDone: name => wiki.makeDir(inFolder(folder, name)) });
  const rename = () => current && setAsk({ title: t('wiki.rename'), value: current.split('/').pop()!, onDone: name => {
    const to = inFolder(parentOf(current), name);
    return wiki.move(current, to).then(() => setCurrent(to));
  } });
  const remove = () => current && wiki.remove(current).then(() => setCurrent(null), (e: any) => wiki.setError(e.code));
  return (
    <SidebarProvider storageKey="vesper.wiki.sidebar" className="vesper-wiki">
      <Sidebar>
        <SidebarHeader>
          <WikiNewFileAction onCreate={newFile} />
          <SidebarTrigger />
        </SidebarHeader>
        <SidebarContent>
          <Stack gap={1} className="vesper-wiki-search">
            <Input type="search" value={query} placeholder={t('wiki.search')} aria-label={t('wiki.search')} onInput={(e: any) => search(e.currentTarget.value)} />
          </Stack>
          {hits ? (
            <Stack gap={1}>
              {hits.length === 0 && <TypographyMuted>{t('wiki.no_hits')}</TypographyMuted>}
              {hits.map((h, i) => (
                <Item key={i} onClick={() => setCurrent(h.path)} title={h.path}>
                  <ItemContent>
                    <ItemTitle>{h.path}{h.line ? `:${h.line}` : ''}</ItemTitle>
                    {h.text && <ItemDescription>{h.text}</ItemDescription>}
                  </ItemContent>
                </Item>
              ))}
            </Stack>
          ) : (
            <SidebarMenu>
              <Tree entries={wiki.entries} depth={0} open={open} toggle={toggle} current={current} pick={e => setCurrent(e.path)} />
            </SidebarMenu>
          )}
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenuButton icon="folder" onClick={newFolder}>{t('wiki.new_folder')}</SidebarMenuButton>
        </SidebarFooter>
      </Sidebar>
      <Stack as="main" grow className="vesper-wiki-main">
        {wiki.error && <Alert tone="err" icon="warning" onDismiss={() => wiki.setError(null)}>{errorText(wiki.error)}</Alert>}
        {current ? <Editor key={current} path={current} onRename={rename} onDelete={remove} /> : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia icon="book" />
              <EmptyTitle>{t('wiki.none')}</EmptyTitle>
            </EmptyHeader>
            <TypographyMuted>{wiki.root}</TypographyMuted>
          </Empty>
        )}
      </Stack>
      {ask && <NameDialog ask={ask} onClose={() => setAsk(null)} />}
    </SidebarProvider>
  );
}

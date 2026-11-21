// Editor tab: the person's workspace, one folder at a time on the left, the
// open file on the right (Ctrl+S saves; a change made elsewhere is shown,
// never overwritten), and ▶ runs a script (it asks, like any run).
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { CodeEditor, langOf } from '/ui/components/basics/code-editor/CodeEditor.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Sidebar, SidebarContent, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger } from '/ui/components/basics/sidebar/Sidebar.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import { onNavigate, takeLink, type Link } from '../../../navigate';
import { RUNNABLE, useFile, useFolders, type Entry } from '../scripts/editor';
import './editor.css';

function Folder({ path, depth, folders, open, toggle, current, pick }: {
  path: string; depth: number; folders: ReturnType<typeof useFolders>; open: Set<string>; toggle: (p: string) => void; current: string | null; pick: (e: Entry) => void;
}) {
  const list = folders.dirs[path];
  if (!list) return null;
  return (
    <SidebarMenu>
      {list.map(entry => (
        <SidebarMenuItem key={entry.path}>
          <SidebarMenuButton icon={entry.dir ? 'folder' : 'file'} active={entry.path === current} title={entry.path}
            onClick={() => (entry.dir ? toggle(entry.path) : pick(entry))}>
            <span style={{ paddingLeft: `${depth * 12}px` }}>{entry.name}</span>
          </SidebarMenuButton>
          {entry.dir && open.has(entry.path) && <Folder path={entry.path} depth={depth + 1} folders={folders} open={open} toggle={toggle} current={current} pick={pick} />}
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
}

function FileView({ path }: { path: string }) {
  const file = useFile(path);
  const runnable = RUNNABLE.test(path);
  return (
    <Stack gap={2} className="vesper-editor-file">
      <Row gap={1} wrap>
        <span class="vesper-editor-path" title={path}>{path}</span>
        {file.dirty && <Badge variant="outline">{t('editor.unsaved')}</Badge>}
        <Spacer />
        <Button iconOnly variant="ghost" icon="save" title={t('editor.save')} disabled={!file.dirty} onClick={file.save} />
        {runnable && <Button iconOnly variant="ghost" icon="play" title={t('editor.run')} disabled={file.run === 'running'} onClick={file.execute} />}
      </Row>
      {file.error && <Alert tone="err" icon="warning">{errorText(file.error)}</Alert>}
      {file.conflict && (
        <Alert tone="err" icon="warning">
          {t('editor.conflict')}
          <Row gap={2} wrap>
            <Button size="sm" onClick={file.takeTheirs}>{t('wiki.take_theirs')}</Button>
            <Button size="sm" variant="primary" onClick={file.keepMine}>{t('wiki.keep_mine')}</Button>
          </Row>
        </Alert>
      )}
      <Stack gap={0} h="fill" minH={240}>
        <CodeEditor value={file.text} onChange={file.setText} onSave={file.save} lang={langOf(path)} label={path} />
      </Stack>
      {file.run === 'running' && <Row gap={1}><Spinner size={14} /> {t('editor.running')}</Row>}
      {file.run && file.run !== 'running' && (
        <Stack gap={1} className="vesper-editor-output">
          <Row gap={1}>
            <Badge variant={file.run.ok ? 'green' : 'destructive'}>{t(file.run.ok ? 'editor.ok' : 'editor.failed')}</Badge>
            <TypographyMuted>{file.run.duration_ms} ms</TypographyMuted>
          </Row>
          {file.run.stdout && <CodeView lang="output" text={file.run.stdout} />}
          {(file.run.stderr || file.run.error) && <CodeView lang="stderr" text={[file.run.stderr, file.run.error].filter(Boolean).join('\n')} />}
        </Stack>
      )}
    </Stack>
  );
}

export function Editor() {
  const folders = useFolders();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [current, setCurrent] = useState<string | null>(null);
  const toggle = (path: string) => {
    if (!folders.dirs[path]) folders.load(path);
    setOpen(s => { const n = new Set(s); n.has(path) ? n.delete(path) : n.add(path); return n; });
  };
  // From Chat -> Changes -> Open in Editor: use the existing editor's file
  // endpoint (with its root/permission checks), never a second file viewer.
  useEffect(() => {
    const openLink = (link: Link | null) => {
      if (!link?.id) return;
      const path = link.id.replace(/\\/g, '/');
      setCurrent(path);
      const parts = path.split('/').filter(Boolean);
      const parents = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
      setOpen(current => new Set([...current, ...parents]));
      for (const dir of parents) folders.load(dir).catch(() => {});
    };
    openLink(takeLink('editor'));
    return onNavigate(link => { if (link.view === 'editor') openLink(takeLink('editor')); });
  }, []);
  return (
    <SidebarProvider storageKey="vesper.editor.sidebar" className="vesper-editor">
      <Sidebar>
        <SidebarHeader>
          <span class="vesper-editor-root" title={folders.root}>{folders.root.split(/[\\/]/).filter(Boolean).pop() ?? ''}</span>
          <SidebarTrigger />
        </SidebarHeader>
        <SidebarContent>
          <Folder path="" depth={0} folders={folders} open={open} toggle={toggle} current={current} pick={e => setCurrent(e.path)} />
        </SidebarContent>
      </Sidebar>
      <Stack as="main" grow className="vesper-editor-main">
        {current ? <FileView key={current} path={current} /> : (
          <Empty>
            <EmptyHeader><EmptyMedia icon="code" /><EmptyTitle>{t('editor.none')}</EmptyTitle></EmptyHeader>
            <TypographyMuted>{folders.root}</TypographyMuted>
          </Empty>
        )}
      </Stack>
    </SidebarProvider>
  );
}

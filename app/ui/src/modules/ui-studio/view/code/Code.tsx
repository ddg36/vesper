// Code mode (docs/UI_STUDIO.md): the real files in an editor, the page with
// the change beside it, every change a blueprint (saved as you type, kept
// with "I like it", thrown away with Discard). Needs the dev server; inside
// one of its own previews it shows nothing (frames of itself forever).
import { useMediaQuery } from '/ui/components/basics/_shared/useMediaQuery.tsx';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '/ui/components/basics/alert-dialog/AlertDialog.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Kbd } from '/ui/components/basics/kbd/Kbd.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '/ui/components/basics/resizable/Resizable.tsx';
import { SheetContent } from '/ui/components/basics/sheet/Sheet.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { useState } from 'preact/hooks';
import { t } from '../../../../i18n';
import { usePlace } from '../../../../place';
import { openInVscode, slug, useCode, type View } from '../../scripts/code';
import { type Picked, related, type Source } from '../../scripts/inspect';
import type { CssRuntimeSnapshot } from '/ui/components/demo_uistudio/css-inspector/runtime.ts';
import { Changes } from './Changes';
import { EditorPane } from './EditorPane';
import { Files } from './Files';
import { Preview } from './Preview';

const KEYS = ['tab', 'comment', 'duplicate', 'delete', 'move', 'undo', 'menu', 'pick'] as const;

function Guard() {
  if (window.self !== window.top) return <Alert tone="info" icon="info">{t('studio.k.in_frame')}</Alert>;
  if (!import.meta.env.DEV) return <Alert tone="warn" icon="warning">{t('studio.g.needs_dev')}</Alert>;
  return null;
}

export function Code({ session }: { session: string }) {
  const guard = Guard();
  if (guard) return <Stack w="fill" h="fill" className="vesper-code-guard">{guard}</Stack>;
  return <CodeTool session={session} />;
}

function CodeTool({ session }: { session: string }) {
  const s = useCode(session);
  const narrow = useMediaQuery('(max-width: 900px)');
  const at = `studio.code.${slug(session)}`;
  const [view, setView] = usePlace<View>(`${at}.view`, 'split', v => v === 'code' || v === 'split' || v === 'preview');
  const [ratio, setRatio] = usePlace(`${at}.ratio`, 0.5, v => typeof v === 'number' && v >= 0.2 && v <= 0.8);
  const [filesOpen, setFilesOpen] = usePlace(`${at}.files`, !narrow, v => typeof v === 'boolean');
  const [dest, setDest] = usePlace<'code' | 'vscode'>(`${at}.dest`, 'code', v => v === 'code' || v === 'vscode');
  const [wrap, setWrap] = usePlace(`${at}.wrap`, false, v => typeof v === 'boolean');
  const [panel, setPanel] = useState(false);
  const [help, setHelp] = useState(false);
  const [confirm, setConfirm] = useState<'keep' | 'discard' | null>(null);
  const [runtimeCss, setRuntimeCss] = useState<CssRuntimeSnapshot | null>(null);

  const go = (src: Source) => { s.open(src.file, { line: src.line, col: src.col }); if (view === 'preview') setView('split'); };
  const saved = s.saved.state === 'saving' ? <Badge variant="outline"><Spinner size={10} /> {t('studio.k.saving')}</Badge>
    : s.saved.state === 'error' ? <Badge variant="destructive" title={s.saved.message}>{t('studio.k.save_error')}</Badge>
    : s.saved.state === 'held' ? <Badge variant="destructive" title={s.saved.message}>{t('studio.k.held')}</Badge>
    : s.exists ? <Badge variant="green" title={s.saved.message}>{t('studio.k.saved', { n: s.edits.length })}</Badge>
    : <Badge variant="outline">{t('studio.k.unsaved')}</Badge>;

  const editor = s.tab ? <EditorPane s={s} wrap={wrap} onWrap={() => setWrap(w => !w)} runtimeCss={runtimeCss} /> : (
    <Stack w="fill" h="fill" align="center" justify="center">
      <Empty>
        <EmptyHeader>
          <EmptyMedia icon="code" />
          <EmptyTitle>{t('studio.k.empty')}</EmptyTitle>
          <EmptyDescription>{t('studio.k.empty_hint')}</EmptyDescription>
        </EmptyHeader>
        {!filesOpen && <Button size="sm" icon="folder" onClick={() => setFilesOpen(true)}>{t('studio.k.files')}</Button>}
      </Empty>
    </Stack>
  );
  const find = async (p: Picked) => {
    const list = await related(p, s.read);
    if (dest === 'vscode') {
      openInVscode(list).catch(err => s.setNotice({ ok: false, message: String(err.message ?? err) }));
      return;
    }
    for (const r of list) await s.open(r.file);
    const first = list[0];
    if (first) go({ file: first.file, line: first.line ?? 1, col: first.col ?? 1 });
  };
  const preview = <Preview s={s} onGo={go} onFind={find} onInspectCss={setRuntimeCss} dest={dest} onDest={setDest} />;
  const files = <Files s={s} w={narrow ? 'fill' : 240} onOpen={narrow ? () => setFilesOpen(false) : undefined} />;

  return (
    <Stack gap={0} w="fill" h="fill" className="vesper-code">
      <Row gap={1} scroll className="vesper-code-bar">
        <Button iconOnly size="sm" variant="ghost" icon={filesOpen ? 'sidebarCollapse' : 'sidebarExpand'} title={t('studio.k.files')} onClick={() => setFilesOpen(o => !o)} />
        <Stack w={180}>
          <Input value={s.meta.title} placeholder={s.name} aria-label={t('studio.k.title')} title={t('studio.k.title_hint', { name: s.name })}
            onInput={(e: Event) => s.setMeta({ title: (e.currentTarget as HTMLInputElement).value })} />
        </Stack>
        <Stack w={130}>
          <Input value={s.meta.page} placeholder="/" aria-label={t('studio.k.page')} title={t('studio.k.page_hint')}
            onInput={(e: Event) => s.setMeta({ page: (e.currentTarget as HTMLInputElement).value || '/' })} />
        </Stack>
        {saved}
        <ToggleGroup value={view} onValueChange={(v: View | null) => v && setView(v)}>
          <ToggleGroupItem value="code" icon="code" title={t('studio.k.view.code')}>{narrow ? '' : t('studio.k.view.code')}</ToggleGroupItem>
          <ToggleGroupItem value="split" icon="split" title={t('studio.k.view.split')}>{narrow ? '' : t('studio.k.view.split')}</ToggleGroupItem>
          <ToggleGroupItem value="preview" icon="eye" title={t('studio.k.view.preview')}>{narrow ? '' : t('studio.k.view.preview')}</ToggleGroupItem>
        </ToggleGroup>
        <Spacer />
        <Button size="sm" variant="ghost" icon="layers" onClick={() => { s.refreshDrafts(); setPanel(true); }}>{t('studio.k.changes')} {s.edits.length}</Button>
        <Button iconOnly size="sm" variant="ghost" icon="check" title={t('studio.g.check_hint')} disabled={!s.exists} onClick={s.check} />
        <Button size="sm" variant="primary" icon="heart" title={t('studio.g.like_hint')} disabled={!s.exists || !s.edits.length} onClick={() => setConfirm('keep')}>{t('studio.g.like')}</Button>
        <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('studio.k.discard')} disabled={!s.exists && !s.edits.length} onClick={() => setConfirm('discard')} />
        <Button iconOnly size="sm" variant="ghost" icon="info" title={t('studio.k.help')} onClick={() => setHelp(true)} />
      </Row>
      {s.notice && (
        <Alert tone={s.notice.ok ? 'ok' : 'err'} icon={s.notice.ok ? 'check' : 'warning'} onDismiss={() => s.setNotice(null)}>
          <pre class="vesper-code-notice">{s.notice.message}</pre>
        </Alert>
      )}
      <Row gap={0} align="stretch" w="fill" h="fill">
        {filesOpen && !narrow && files}
        {filesOpen && narrow && <SheetContent open side="left" onOpenChange={() => setFilesOpen(false)}>{files}</SheetContent>}
        {s.loading ? <Stack w="fill" h="fill" align="center" justify="center"><Spinner /></Stack>
          : view === 'code' ? editor
          : view === 'preview' ? preview
          : (
            <Stack gap={0} w="fill" h="fill">
              <ResizablePanelGroup className="vesper-code-split" direction={narrow ? 'vertical' : 'horizontal'} ratio={ratio} onRatioChange={setRatio} min={0.2} max={0.8}>
                <ResizablePanel>{editor}</ResizablePanel>
                <ResizableHandle direction={narrow ? 'vertical' : 'horizontal'} label={t('studio.k.resize')} />
                <ResizablePanel slot="last">{preview}</ResizablePanel>
              </ResizablePanelGroup>
            </Stack>
          )}
      </Row>
      {panel && <SheetContent open side="right" onOpenChange={() => setPanel(false)}><Changes s={s} onGo={file => { s.open(file); setPanel(false); }} /></SheetContent>}
      {confirm && (
        <AlertDialog open onOpenChange={() => setConfirm(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t(confirm === 'keep' ? 'studio.k.keep_title' : 'studio.k.discard_title')}</AlertDialogTitle>
              <AlertDialogDescription>{t(confirm === 'keep' ? 'studio.k.keep_body' : 'studio.k.discard_body', { n: s.edits.length, files: new Set(s.edits.map(e => e.file)).size })}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setConfirm(null)}>{t('studio.k.cancel')}</AlertDialogCancel>
              <AlertDialogAction danger={confirm === 'discard'} onClick={() => { (confirm === 'keep' ? s.keep : s.discard)(); setConfirm(null); }}>
                {t(confirm === 'keep' ? 'studio.g.like' : 'studio.k.discard')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {help && (
        <DialogContent open onOpenChange={() => setHelp(false)}>
          <DialogHeader><DialogTitle>{t('studio.k.help')}</DialogTitle></DialogHeader>
          <Stack gap={2}>
            <TypographyMuted>{t('studio.k.about', { name: s.name })}</TypographyMuted>
            {KEYS.map(k => <Row key={k} gap={2}><Kbd>{t(`studio.k.keys.${k}`)}</Kbd><TypographyMuted>{t(`studio.k.keys.${k}_hint`)}</TypographyMuted></Row>)}
          </Stack>
        </DialogContent>
      )}
    </Stack>
  );
}

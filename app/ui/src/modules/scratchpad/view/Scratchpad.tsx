import { useState } from 'preact/hooks';
// Scratchpad tab: the note list and the open note. Pi writes here too
// (notes.* tools); its blocks appear live.
import { Button } from '/ui/components/basics/button/Button.tsx';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '/ui/components/basics/alert-dialog/AlertDialog.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '/ui/components/basics/resizable/Resizable.tsx';
import { useMediaQuery } from '/ui/components/basics/_shared/useMediaQuery.tsx';
import { usePlace } from '../../../place';
import { NoteChat } from './NoteChat';
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuAction, SidebarMenuActions, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from '/ui/components/basics/sidebar/Sidebar.tsx';
import { t } from '../../../i18n';
import { useNotes } from '../scripts/notes';
import { NoteEditor } from './NoteEditor';
import './scratchpad.css';

function NoteList({ notes }: { notes: ReturnType<typeof useNotes> }) {
  const { collapsed } = useSidebar();
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  return (
    <Sidebar>
      <SidebarHeader>
        {collapsed ? <Button iconOnly variant="primary" icon="plus" title={t('scratchpad.new')} onClick={notes.create} />
          : <Button variant="primary" icon="plus" onClick={notes.create}>{t('scratchpad.new')}</Button>}
        <SidebarTrigger />
      </SidebarHeader>
      <SidebarContent>
        <SidebarMenu>
          {notes.notes.map(note => (
            <SidebarMenuItem key={note.id}>
              <SidebarMenuButton icon="note" active={note.id === notes.current} title={note.title} onClick={() => notes.open(note.id)}>
                {note.title || t('scratchpad.untitled')}
              </SidebarMenuButton>
              <SidebarMenuActions>
                <SidebarMenuAction icon="package" label={t('chat.archive')} onClick={() => notes.archive(note.id)} />
              </SidebarMenuActions>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
        {notes.showingArchived && (
          <SidebarGroup>
            <SidebarGroupLabel>{t('scratchpad.archived')}</SidebarGroupLabel>
            {notes.archived.length === 0 && !collapsed && <TypographyMuted>{t('scratchpad.no_archived')}</TypographyMuted>}
            <SidebarMenu>
              {notes.archived.map(note => (
                <SidebarMenuItem key={note.id}>
                  <SidebarMenuButton icon="package" title={note.title}>{note.title || t('scratchpad.untitled')}</SidebarMenuButton>
                  <SidebarMenuActions>
                    <SidebarMenuAction icon="refresh" label={t('scratchpad.restore')} onClick={() => notes.restore(note.id)} />
                    <SidebarMenuAction icon="trash" label={t('scratchpad.delete_note')} onClick={() => setDeleting(note)} />
                  </SidebarMenuActions>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenuButton icon="package" onClick={() => notes.showArchived(!notes.showingArchived)}>{t(notes.showingArchived ? 'scratchpad.hide_archived' : 'scratchpad.show_archived')}</SidebarMenuButton>
      </SidebarFooter>
      {deleting && (
        <AlertDialog open onOpenChange={open => { if (!open) setDeleting(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('scratchpad.delete_note_title', { title: deleting.title || t('scratchpad.untitled') })}</AlertDialogTitle>
              <AlertDialogDescription>{t('scratchpad.delete_note_warning')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setDeleting(null)}>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction danger onClick={() => notes.deleteArchived(deleting.id).then(() => setDeleting(null))}>{t('scratchpad.delete_note')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Sidebar>
  );
}

export function Scratchpad() {
  const notes = useNotes();
  const open = notes.notes.find(n => n.id === notes.current);
  // The note's own chat, docked beside it (below it on a phone).
  const [dock, setDock] = usePlace('scratchpad.dock', false, v => typeof v === 'boolean');
  const [ratio, setRatio] = usePlace('scratchpad.dock_ratio', 0.6, v => typeof v === 'number' && v > 0.2 && v < 0.85);
  const narrow = useMediaQuery('(max-width: 760px)');
  // Full chat dock requires a desktop/browser user session. The extension
  // iframe currently holds only a scoped Scratchpad pairing capability.
  const embedded = window.parent !== window && new URLSearchParams(location.search).get('vesper_embed') === '1';
  const editor = open && <NoteEditor key={open.id} note={open} onRename={title => notes.rename(open.id, title)} onIcon={icon => notes.setIcon(open.id, icon)}
    onNew={notes.create} onArchive={() => notes.archive(open.id)} chatOpen={!embedded && dock} onChat={embedded ? undefined : () => setDock(!dock)} />;
  if (open && dock && !embedded) {
    return (
      <SidebarProvider storageKey="vesper.scratchpad.sidebar" className="vesper-scratchpad">
        <NoteList notes={notes} />
        <Stack gap={0} grow minH={0}>
          <ResizablePanelGroup direction={narrow ? 'vertical' : 'horizontal'} ratio={ratio} onRatioChange={setRatio} min={0.25} max={0.8}>
          <ResizablePanel><Stack as="main" grow overflow="scroll-y">{editor}</Stack></ResizablePanel>
          <ResizableHandle direction={narrow ? 'vertical' : 'horizontal'} label={t('scratchpad.chat')} />
          <ResizablePanel slot="last"><NoteChat key={open.id} noteId={open.id} /></ResizablePanel>
          </ResizablePanelGroup>
        </Stack>
      </SidebarProvider>
    );
  }
  return (
    <SidebarProvider storageKey="vesper.scratchpad.sidebar" className="vesper-scratchpad">
      <NoteList notes={notes} />
      <Stack as="main" grow w="fill" overflow="scroll-y">
        {open ? editor : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia icon="note" />
              <EmptyTitle>{t('scratchpad.none')}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        )}
      </Stack>
    </SidebarProvider>
  );
}

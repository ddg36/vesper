// Scratchpad tab: the note list and the open note. Pi writes here too
// (notes.* tools); its blocks appear live.
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Sidebar, SidebarContent, SidebarHeader, SidebarMenu, SidebarMenuAction, SidebarMenuActions, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from '/ui/components/basics/sidebar/Sidebar.tsx';
import { t } from '../../../i18n';
import { useNotes } from '../scripts/notes';
import { NoteEditor } from './NoteEditor';
import './scratchpad.css';

function NoteList({ notes }: { notes: ReturnType<typeof useNotes> }) {
  const { collapsed } = useSidebar();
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
      </SidebarContent>
    </Sidebar>
  );
}

export function Scratchpad() {
  const notes = useNotes();
  const open = notes.notes.find(n => n.id === notes.current);
  return (
    <SidebarProvider storageKey="vesper.scratchpad.sidebar" className="vesper-scratchpad">
      <NoteList notes={notes} />
      <main class="vesper-scratchpad-main">
        {open ? <NoteEditor key={open.id} note={open} onRename={title => notes.rename(open.id, title)} /> : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia icon="note" />
              <EmptyTitle>{t('scratchpad.none')}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        )}
      </main>
    </SidebarProvider>
  );
}

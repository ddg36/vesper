// Chat navigation and conversation list share the same sidebar.
import { useState } from 'preact/hooks';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '/ui/components/basics/alert-dialog/AlertDialog.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuAction, SidebarMenuActions, SidebarMenuButton, SidebarMenuItem, SidebarTrigger, useSidebar } from '/ui/components/basics/sidebar/Sidebar.tsx';
import { TrashDialog } from './TrashDialog';
import { folderName } from './WorkspacePicker';
import { t } from '../../../../i18n';
import { groupByAge } from '../../scripts/chat/groups';
import { withoutMarkers } from '../../scripts/chat/markers';
import type { ChatSummary, Chats } from '../../scripts/chat/useChats';
import { useMoods } from '../../scripts/characters/useMoods';
import { emotionColor } from '../../scripts/characters/sprites';

export const title = (chat: ChatSummary) => withoutMarkers(chat.name || chat.title) || (chat.name || chat.title ? t('chat.image') : t('chat.untitled', { time: new Date(chat.updated_at).toLocaleString() }));

function RenameDialog({ chat, onSave, onClose }: { chat: ChatSummary; onSave: (title: string) => Promise<unknown>; onClose: () => void }) {
 const [value, setValue] = useState(chat.name || chat.title);
 return (
 <DialogContent open onOpenChange={onClose}>
 <form onSubmit={async e => { e.preventDefault(); await onSave(value); onClose(); }}>
 <DialogHeader><DialogTitle>{t('chat.rename')}</DialogTitle></DialogHeader>
 <Input autoFocus maxLength={200} value={value} onInput={(e: any) => setValue(e.currentTarget.value)} />
 <DialogFooter>
 <Button onClick={onClose}>{t('common.cancel')}</Button>
 <Button type="submit" variant="primary">{t('common.save')}</Button>
 </DialogFooter>
 </form>
 </DialogContent>
 );
}

function DeleteDialog({ targets, onDelete, onClose }: { targets: ChatSummary[]; onDelete: () => Promise<unknown>; onClose: () => void }) {
 return (
 <AlertDialog open onOpenChange={onClose}>
 <AlertDialogContent>
 <AlertDialogHeader>
 <AlertDialogTitle>{targets.length === 1? t('chat.delete_one', { title: title(targets[0]) }) : t('chat.delete_many', { count: targets.length })}</AlertDialogTitle>
 <AlertDialogDescription>{t('chat.delete_warning')}</AlertDialogDescription>
 </AlertDialogHeader>
 <AlertDialogFooter>
 <AlertDialogCancel onClick={onClose}>{t('common.cancel')}</AlertDialogCancel>
 <AlertDialogAction danger onClick={() => onDelete().then(onClose)}>{t('chat.delete')}</AlertDialogAction>
 </AlertDialogFooter>
 </AlertDialogContent>
 </AlertDialog>
 );
}

function ChatRow({ chat, chats, onRename, onOpen, mood }: { chat: ChatSummary; chats: Chats; onRename: (chat: ChatSummary) => void; onOpen: () => void; mood?: string }) {
 return (
 <SidebarMenuItem>
 <SidebarMenuButton icon={chat.pinned? 'bookmark' : 'bot'} active={chat.id === chats.current} title={title(chat)} description={chat.workspace? folderName(chat.workspace) : undefined} onClick={() => { chats.open(chat.id); onOpen(); }}>{mood && <span class="vesper-mood-dot" title={mood} style={{ background: emotionColor(mood) }} />}{title(chat)}</SidebarMenuButton>
 <SidebarMenuActions>
 <SidebarMenuAction icon="edit" label={t('chat.rename')} onClick={() => onRename(chat)} />
 <SidebarMenuAction icon="bookmark" label={t(chat.pinned? 'chat.unpin' : 'chat.pin')} onClick={() => chats.togglePin(chat)} />
 <SidebarMenuAction icon="package" label={t('chat.archive')} onClick={() => chats.archive(chat.id)} />
 </SidebarMenuActions>
 </SidebarMenuItem>
 );
}

type Props = { chats: Chats; mode: 'chat' | 'characters'; onModeChange: (mode: 'chat' | 'characters') => void; onPiSessions: () => void; };

export function ChatList({ chats, mode, onModeChange, onPiSessions }: Props) {
 const moods = useMoods();
 const [renaming, setRenaming] = useState<ChatSummary | null>(null);
 const [deleting, setDeleting] = useState<ChatSummary[] | null>(null);
 const [trash, setTrash] = useState(false);
 const { collapsed, dismiss } = useSidebar();
 const showingArchived = chats.archived!== null;
 const pinned = chats.chats.filter(c => c.pinned);
 const rest = chats.chats.filter(c =>!c.pinned);
 return (
 <Sidebar>
 <SidebarHeader logo="none">
 {collapsed? <Button iconOnly variant="primary" icon="plus" title={t('chat.new')} onClick={chats.create} /> : <Button variant="primary" icon="plus" onClick={chats.create}>{t('chat.new')}</Button>}
 <SidebarTrigger />
 </SidebarHeader>
 {collapsed ? (
 <div class="vesper-chat-sidebar-modes is-collapsed">
 <Button iconOnly variant={mode === 'chat' ? 'secondary' : 'ghost'} icon="bot" title={t('chat.tab_chats')} onClick={() => { onModeChange('chat'); dismiss(); }} />
 <Button iconOnly variant={mode === 'characters' ? 'secondary' : 'ghost'} icon="user" title={t('chat.tab_characters')} onClick={() => { onModeChange('characters'); dismiss(); }} />
 </div>
 ) : (
 <Tabs value={mode} onValueChange={next => { onModeChange(next); dismiss(); }} className="vesper-chat-sidebar-modes">
 <TabsList variant="underline" size="sm" fullWidth>
 <TabsTrigger value="chat" icon="bot" count={chats.chats.length}>{t('chat.tab_chats')}</TabsTrigger>
 <TabsTrigger value="characters" icon="user">{t('chat.tab_characters')}</TabsTrigger>
 </TabsList>
 </Tabs>
 )}
 <SidebarContent>
 {pinned.length > 0 && (<SidebarGroup><SidebarGroupLabel>{t('chat.pinned')}</SidebarGroupLabel><SidebarMenu>{pinned.map(chat => <ChatRow key={chat.id} chat={chat} chats={chats} onRename={setRenaming} mood={moods[chat.id]} onOpen={dismiss} />)}</SidebarMenu></SidebarGroup>)}
 {rest.length === 0 && <SidebarGroup><SidebarGroupLabel>{t('chat.chats')}</SidebarGroupLabel></SidebarGroup>}
 {groupByAge(rest).map(group => (<SidebarGroup key={group.age}><SidebarGroupLabel>{t(`chat.group_${group.age}`)}</SidebarGroupLabel><SidebarMenu>{group.chats.map(chat => <ChatRow key={chat.id} chat={chat} chats={chats} onRename={setRenaming} mood={moods[chat.id]} onOpen={dismiss} />)}</SidebarMenu></SidebarGroup>))}
 {showingArchived && (<SidebarGroup><SidebarGroupLabel>{t('chat.archived')}</SidebarGroupLabel>{chats.archived!.length === 0 &&!collapsed && <TypographyMuted>{t('chat.no_archived')}</TypographyMuted>}<SidebarMenu>{chats.archived!.map(chat => (<SidebarMenuItem key={chat.id}><SidebarMenuButton icon="package" title={title(chat)} description={chat.workspace? folderName(chat.workspace) : undefined}>{title(chat)}</SidebarMenuButton><SidebarMenuActions><SidebarMenuAction icon="refresh" label={t('chat.restore')} onClick={() => chats.restore(chat.id)} /><SidebarMenuAction icon="trash" label={t('chat.delete')} onClick={() => setDeleting([chat])} /></SidebarMenuActions></SidebarMenuItem>))}</SidebarMenu></SidebarGroup>)}
 </SidebarContent>
 <SidebarFooter>
 <SidebarMenuButton icon="folder" onClick={onPiSessions}>{t('pi_sessions.title')}</SidebarMenuButton>
 <SidebarMenuButton icon="trash" onClick={() => setTrash(true)}>{t('trash.title')}</SidebarMenuButton>
 {showingArchived && chats.archived!.length > 0 && (<SidebarMenuButton icon="trash" onClick={() => setDeleting(chats.archived)}>{t('chat.delete_archived')}</SidebarMenuButton>)}
 <SidebarMenuButton icon="package" onClick={() => chats.showArchived(!showingArchived)}>{t(showingArchived? 'chat.hide_archived' : 'chat.show_archived')}</SidebarMenuButton>
 </SidebarFooter>
 {renaming && <RenameDialog chat={renaming} onSave={value => chats.rename(renaming.id, value)} onClose={() => setRenaming(null)} />}
 {trash && <TrashDialog onOpen={id => { chats.open(id); setTrash(false); }} onClose={() => setTrash(false)} />}
 {deleting && <DeleteDialog targets={deleting} onDelete={() => chats.remove(deleting.map(c => c.id))} onClose={() => setDeleting(null)} />}
 </Sidebar>
 );
}

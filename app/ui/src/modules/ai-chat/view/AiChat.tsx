// ai-chat root: the chats (a deck of open chats, a grid, Mission Control) and,
// beside them, the characters they can be played with (view/characters/).
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { SidebarProvider } from '/ui/components/basics/sidebar/Sidebar.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { t } from '../../../i18n';
import { useChats } from '../scripts/chat/useChats';
import { activeDeck } from '../scripts/chat/activeDeck';
import { ChatList, title } from './chat/ChatList';
import { ChatView } from './chat/ChatView';
import { SessionPreview } from './chat/SessionPreview';
import { MissionPanel } from './chat/MissionPanel';
import { PiSessionsDialog } from './chat/PiSessionsDialog';
import './chat/chat.css';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { usePlace } from '../../../place';
import { CharactersHub } from './characters/CharactersHub.tsx';
import { useSpriteQueue } from '../scripts/characters/spriteQueue.ts';
import { toast } from '/ui/components/basics/sonner/Sonner.tsx';

const DECK_MAX = 4;
type AiChatMode = 'chat' | 'characters';

export function AiChat() {
 // Expressions queued for an idle machine are drawn while this tab is open (scripts/characters/spriteQueue.ts).
 useSpriteQueue();
 const chats = useChats();
 const [deck, setDeck] = useState<string[]>([]);
 const [grid, setGrid] = usePlace('chat.grid', false, v => typeof v === 'boolean');
 const [mission, setMission] = usePlace('chat.mission', false, v => typeof v === 'boolean');
 const [duo, setDuo] = usePlace('chat.duo', false, v => typeof v === 'boolean');
 const [sessions, setSessions] = useState<string | null>(null);
 const [mode, setMode] = usePlace<AiChatMode>('chat.mode', 'chat', v => v === 'chat' || v === 'characters');

 useEffect(() => {
 if (chats.current) setDeck(d => activeDeck(d, chats.current, DECK_MAX));
 }, [chats.current]);

 // FIX: previous code filtered deck by chats.chats existence, so a chat just created via
 // /characters/:id/chat was in deck but not yet in chats.chats (reload async) -> live=[] -> black screen
 // Include the selected chat during render, not after a delayed effect.
 // Otherwise switching from a fresh chat can briefly hide every slot.
 const live = activeDeck(deck, chats.current, DECK_MAX);
 const existing = (id: string) => chats.chats.some(c => c.id === id);
 const close = (id: string) => {
 const rest = deck.filter(d => d!== id);
 setDeck(rest);
 if (id === chats.current) rest.length? chats.open(rest[rest.length - 1]) : chats.open(null);
 };
 const openChats = (ids: string[]) => {
 setDeck(d => [...d.filter(x =>!ids.includes(x)),...ids].slice(-DECK_MAX));
 chats.open(ids[0]);
 if (ids.length > 1) setGrid(true);
 };
 const createChat = async () => {
   try {
     await chats.create();
     setMode('chat');
   } catch (error) {
     toast.error(t('chat.new'), { description: String((error as Error).message ?? error) });
   }
 };
 const createChatIn = async (workspace: string) => {
   await chats.createIn(workspace);
   setMode('chat');
 };
 const tiled = grid && live.length > 1;
 const view = (id: string) => {
 const chat = chats.chats.find(c => c.id === id);
 return (
 <Stack key={`${id}:${chat?.workspace?? ''}`} gap={0} grow className={['vesper-chat-deck-slot', tiled && id === chats.current && 'is-active'].filter(Boolean).join(' ')}
 data-chat-id={id} hidden={(!tiled && id!== chats.current) ||!!chats.preview} onPointerDownCapture={() => tiled && id!== chats.current && chats.open(id)}>
 <ChatView chatId={id}
 initialDraft={chat?.draft?? ''}
 onDraft={draft => existing(id)? chats.saveDraft(id, draft) : Promise.resolve()}
 onNewChat={createChat} onRename={name => existing(id)? chats.rename(id, name) : Promise.resolve()}
 chatMode={chat?.mode?? null}
 onChatMode={mode => existing(id)? chats.setMode(id, mode) : Promise.resolve()}
 workspace={chat?.workspace?? null}
 onWorkspace={path => existing(id)? chats.setWorkspace(id, path) : Promise.resolve()}
 onNewChatIn={createChatIn}
 onSearchSessions={setSessions}
 onOpenChats={openChats}
 onSent={duo && tiled? text => live.filter(other => other!== id).forEach(other => window.dispatchEvent(new CustomEvent('vesper:chat-send', { detail: { chatId: other, text } }))) : undefined} />
 </Stack>
 );
 };

 return (
 <SidebarProvider storageKey="vesper.ai-chat.sidebar" compactAt={900} className="vesper-ai-chat">
 <Stack gap={0} grow h="fill" className="vesper-ai-chat-root">
 <Row gap={0} grow align="stretch" className="vesper-ai-chat-body">
 <ChatList chats={{ ...chats, create: createChat }} mode={mode} onModeChange={setMode} onPiSessions={() => setSessions('')} />
 {sessions!== null && <PiSessionsDialog search={sessions} onOpen={id => { chats.open(id); setSessions(null); }} onPreview={file => { chats.showSession(file); setSessions(null); }} onClose={() => setSessions(null)} />}
 {mode === 'characters'? (<CharactersHub onChat={id => { setMode('chat'); chats.open(id); }} review={{ chats: chats.chats, current: chats.current, saveDraft: chats.saveDraft }} />) : (
 <>
 {chats.preview && <SessionPreview key={chats.preview} file={chats.preview} onContinue={chats.open} onClose={() => chats.showSession(null)} />}
 {live.length > 0 && (
 <Stack gap={0} grow className="vesper-chat-deck" hidden={!!chats.preview ||!chats.current}>
 {live.length > 1 && (
 <Row gap={1} scroll className="vesper-chat-deck-tabs" role="tablist" aria-label={t('chat.deck')}>
 {live.map(id => {
 const chat = chats.chats.find(c => c.id === id);
 const tabTitle = chat? title(chat) : t('chat.loading');
 return (<Row key={id} gap={0} className={`vesper-chat-deck-tab${id === chats.current? ' is-active' : ''}`}><Button size="sm" variant="ghost" role="tab" aria-selected={id === chats.current} title={tabTitle} onClick={() => chats.open(id)}>{tabTitle}</Button><Button iconOnly size="sm" variant="ghost" icon="close" title={t('chat.deck_close')} onClick={() => close(id)} /></Row>);
 })}
 <Spacer />
 {tiled && <Button iconOnly size="sm" variant={duo? 'outline' : 'ghost'} icon="split" title={t('chat.duo_toggle')} onClick={() => setDuo(!duo)} />}
 <Button iconOnly size="sm" variant={mission? 'outline' : 'ghost'} icon="productivity" title={t('chat.mission.toggle')} onClick={() => setMission(!mission)} />
 <Button iconOnly size="sm" variant="ghost" icon={tiled? 'maximize' : 'grid'} title={t(tiled? 'chat.deck_single' : 'chat.deck_grid')} onClick={() => setGrid(!grid)} />
 </Row>
 )}
 {mission && live.length > 1 && <MissionPanel chats={live.map(id => { const c = chats.chats.find(x => x.id === id); return { id, title: c? title(c) : id.slice(0,8), folder: c?.workspace?? null }; })} />}
 <div class={['vesper-chat-deck-slots', tiled && 'is-grid'].filter(Boolean).join(' ')}>{live.map(view)}</div>
 </Stack>
 )}
 {!chats.preview &&!chats.current && (<Stack grow align="center" justify="center"><Empty><EmptyHeader><EmptyMedia icon="bot" /><EmptyTitle>{t('chat.none')}</EmptyTitle></EmptyHeader></Empty></Stack>)}
 </>
 )}
 </Row>
 </Stack>
 </SidebarProvider>
 );
}

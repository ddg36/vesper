// ai-chat tab root. Sub-features: chat (built), voice and cloud (pending).
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { SidebarProvider } from '/ui/components/basics/sidebar/Sidebar.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { t } from '../../../i18n';
import { useChats } from '../scripts/chat/useChats';
import { ChatList, title } from './chat/ChatList';
import { ChatView } from './chat/ChatView';
import { SessionPreview } from './chat/SessionPreview';
import './chat/chat.css';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

// The session deck: the last chats opened stay mounted (still attached, still
// streaming), one tab each; switching is instant and a running turn goes on.
const DECK_MAX = 4;

export function AiChat() {
  const chats = useChats();
  // The view remounts when the folder changes: its Pi restarts there.
  const [deck, setDeck] = useState<string[]>([]);
  useEffect(() => {
    if (chats.current) setDeck(d => (d.includes(chats.current!) ? d : [...d, chats.current!].slice(-DECK_MAX)));
  }, [chats.current]);
  // A chat archived or deleted leaves the deck.
  const live = deck.filter(id => chats.chats.some(c => c.id === id));
  const close = (id: string) => {
    const rest = live.filter(d => d !== id);
    setDeck(rest);
    if (id === chats.current) rest.length ? chats.open(rest[rest.length - 1]) : chats.open(null);
  };
  const view = (id: string) => {
    const chat = chats.chats.find(c => c.id === id);
    return (
      <Stack key={`${id}:${chat?.workspace ?? ''}`} gap={0} grow className="vesper-chat-deck-slot" hidden={id !== chats.current || !!chats.preview}>
        <ChatView chatId={id}
          initialDraft={chat?.draft ?? ''}
          onDraft={draft => chats.saveDraft(id, draft)}
          onNewChat={chats.create} onRename={name => chats.rename(id, name)}
          chatMode={chat?.mode ?? null}
          onChatMode={mode => chats.setMode(id, mode)}
          workspace={chat?.workspace ?? null}
          onWorkspace={path => chats.setWorkspace(id, path)}
          onNewChatIn={chats.createIn} />
      </Stack>
    );
  };
  return (
    <SidebarProvider storageKey="vesper.ai-chat.sidebar" className="vesper-ai-chat">
      <ChatList chats={chats} />
      {chats.preview && <SessionPreview key={chats.preview} file={chats.preview} onContinue={chats.open} onClose={() => chats.showSession(null)} />}
      {live.length > 0 && (
        <Stack gap={0} grow className="vesper-chat-deck" hidden={!!chats.preview || !chats.current}>
          {live.length > 1 && (
            <Row gap={1} scroll className="vesper-chat-deck-tabs" role="tablist" aria-label={t('chat.deck')}>
              {live.map(id => {
                const chat = chats.chats.find(c => c.id === id)!;
                return (
                  <Row key={id} gap={0} className={`vesper-chat-deck-tab${id === chats.current ? ' is-active' : ''}`}>
                    <Button size="sm" variant="ghost" role="tab" aria-selected={id === chats.current} title={title(chat)} onClick={() => chats.open(id)}>{title(chat)}</Button>
                    <Button iconOnly size="sm" variant="ghost" icon="close" title={t('chat.deck_close')} onClick={() => close(id)} />
                  </Row>
                );
              })}
            </Row>
          )}
          {live.map(view)}
        </Stack>
      )}
      {!chats.preview && !chats.current && (
        <Stack grow align="center" justify="center"><Empty>
          <EmptyHeader>
            <EmptyMedia icon="bot" />
            <EmptyTitle>{t('chat.none')}</EmptyTitle>
          </EmptyHeader>
        </Empty></Stack>
      )}
    </SidebarProvider>
  );
}

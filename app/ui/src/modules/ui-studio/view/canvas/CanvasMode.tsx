// Canvas mode: the live canvases the chats build, in the UI Studio's room. It is the chat's own canvas
// panel (a chat is picked, its Pi lane answers), so what the model makes there is what is edited here.
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { api } from '../../../../api';
import { t } from '../../../../i18n';
import { usePlace } from '../../../../place';
import { useChat } from '../../../ai-chat/scripts/chat/useChat';
import type { ChatSummary } from '../../../ai-chat/scripts/chat/useChats';
import { useCanvas } from '../../../ai-chat/scripts/canvas/useCanvas';
import { LiveCanvas } from '../../../ai-chat/view/canvas/LiveCanvas';

function ChatCanvas({ chatId }: { chatId: string }) {
  const chat = useChat(chatId);
  const live = useCanvas(chatId, chat.run, (message, images) => chat.send(message, images));
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => { if (!live.canvas && !live.picker) live.showPicker(); }, 900);
    return () => clearTimeout(timer);
  }, []);
  if (live.picker || live.canvas) return <LiveCanvas live={live} wide={wide} onWide={() => setWide(w => !w)} onSendToNote={() => {}} />;
  return (
    <Stack w="fill" h="fill" align="center" justify="center">
      <Empty>
        <EmptyHeader>
          <EmptyMedia icon="frame" />
          <EmptyTitle>{t('studio.canvas.none')}</EmptyTitle>
          <EmptyDescription>{t('studio.canvas.none_hint')}</EmptyDescription>
        </EmptyHeader>
        <Button size="sm" icon="layers" onClick={live.showPicker}>{t('studio.canvas.list')}</Button>
      </Empty>
    </Stack>
  );
}

export function CanvasMode({ session }: { session: string }) {
  const [chatId, setChatId] = usePlace(`studio.canvas.${session}.chat`, '', v => typeof v === 'string');
  const [chats, setChats] = useState<ChatSummary[]>([]);
  useEffect(() => { api<ChatSummary[]>('/ai-chat/chats').then(list => setChats(list.filter(c => !c.archived_at)), () => {}); }, []);
  const label = (c: ChatSummary) => c.name || c.title || c.id.slice(0, 8);
  return (
    <Stack gap={0} w="fill" h="fill" className="vesper-canvasmode">
      <Row gap={1} scroll className="vesper-canvasmode-bar">
        <NativeSelect value={chatId} aria-label={t('studio.canvas.chat')} title={t('studio.canvas.chat')} onChange={(e: Event) => setChatId((e.currentTarget as HTMLSelectElement).value)}>
          <option value="">{t('studio.canvas.pick_chat')}</option>
          {chats.map(c => <option key={c.id} value={c.id}>{label(c)}</option>)}
        </NativeSelect>
        <Spacer />
      </Row>
      {chatId
        ? <ChatCanvas key={chatId} chatId={chatId} />
        : (
          <Stack w="fill" h="fill" align="center" justify="center">
            <Empty>
              <EmptyHeader>
                <EmptyMedia icon="frame" />
                <EmptyTitle>{t('studio.canvas.pick_chat')}</EmptyTitle>
                <EmptyDescription>{t('studio.canvas.pick_hint')}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </Stack>
        )}
    </Stack>
  );
}

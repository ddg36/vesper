// The note's own chat, docked beside it (Aurora's chat dock): one per note,
// made the first time it opens and the same one after that, on every device.
// It is a full vesper chat; its Pi reads and writes this note with notes.*
// (the open note is notes.current).
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { api } from '../../../api';
import { errorText } from '../../../i18n';
import { ChatView } from '../../ai-chat/view/chat/ChatView';
import '../../ai-chat/view/chat/chat.css';

interface ChatRow { id: string; draft: string; mode: string | null; workspace: string | null }

export function NoteChat({ noteId }: { noteId: string }) {
  const [chat, setChat] = useState<ChatRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    const { chat_id } = await api<{ chat_id: string }>(`/scratchpad/notes/${noteId}/chat`, {});
    const row = (await api<ChatRow[]>('/ai-chat/chats')).find(c => c.id === chat_id);
    if (!row) throw Object.assign(new Error('chat'), { code: 'chat.not_found' });
    setChat(row);
  };
  useEffect(() => { load().catch((e: any) => setError(e.code ?? String(e))); }, [noteId]);
  if (error) return <Alert tone="err" icon="warning">{errorText(error)}</Alert>;
  if (!chat) return <Stack grow align="center" justify="center"><Spinner size={18} /></Stack>;
  const patch = (body: Record<string, unknown>) => api(`/ai-chat/chats/${chat.id}`, body, 'PATCH');
  return (
    <Stack grow gap={0} className="vesper-note-chat">
      <ChatView chatId={chat.id} initialDraft={chat.draft} onDraft={draft => patch({ draft })}
        onNewChat={() => {}} onRename={name => api(`/ai-chat/chats/${chat.id}/name`, { name })}
        chatMode={(chat.mode as any) ?? null} onChatMode={mode => patch({ mode }).then(() => load())}
        workspace={chat.workspace} onWorkspace={workspace => patch({ workspace }).then(() => load())} onNewChatIn={async () => {}} />
    </Stack>
  );
}

// The user's chat list (/api/ai-chat/chats) and which one is open. Rename,
// pin, archive, delete and the composer draft are saved on the server; every device
// refreshes on `chats_changed` (/api/events).
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { onEvent } from '../../../../events';
import { onNavigate, takeLink } from '../../../../navigate';
import type { Mode } from './mode';
import { socket } from './socket';

export interface ChatSummary {
  id: string;
  title: string;
  /** Pi's name for the session (its `/name`, else its first message); '' = nothing sent yet. */
  name: string;
  pinned: boolean;
  draft: string;
  archived_at: number | null;
  mode: Mode | null;
  workspace: string | null;
  updated_at: number;
}

export interface ChatPatch { title?: string; pinned?: boolean; draft?: string; archived?: boolean; mode?: Mode | ''; workspace?: string }

export function useChats() {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [archived, setArchived] = useState<ChatSummary[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  // A Pi session read without being a chat (no row until it is continued).
  const [preview, setPreview] = useState<string | null>(null);
  const showingArchived = useRef(false);
  const reload = () => api<ChatSummary[]>('/ai-chat/chats').then(setChats, () => {});
  const reloadArchived = () => api<ChatSummary[]>('/ai-chat/chats?archived=true').then(setArchived, () => {});

  useEffect(() => {
    socket.connect();
    api<ChatSummary[]>('/ai-chat/chats').then(list => {
      setChats(list);
      setCurrent(c => takeLink('ai-chat')?.id ?? c ?? list[0]?.id ?? null);
    });
    const offNavigate = onNavigate(link => {
      if (link.view === 'ai-chat' && link.id) {
        setPreview(null);
        setCurrent(takeLink('ai-chat')?.id ?? link.id);
      }
    });
    // A draft typed elsewhere does not reorder the list; everything else does.
    const offEvents = onEvent(event => {
      if ((event.type === 'chats_changed' && !event.draft_only) || event.type === 'open') {
        reload();
        if (showingArchived.current) reloadArchived();
      }
    });
    return () => {
      offNavigate();
      offEvents();
    };
  }, []);

  const update = (id: string, patch: ChatPatch) => api<ChatSummary>(`/ai-chat/chats/${id}`, patch, 'PATCH');

  return {
    chats,
    archived,
    current,
    preview,
    showSession: setPreview,
    open: (id: string | null) => {
      setPreview(null);
      setCurrent(id);
    },
    create: async () => {
      const chat = await api<ChatSummary>('/ai-chat/chats', { title: '' });
      setChats(list => [chat, ...list]);
      setCurrent(chat.id);
    },
    // The name is Pi's (`set_session_name`): the same one `pi --resume` shows.
    rename: (id: string, name: string) => api(`/ai-chat/chats/${id}/name`, { name }).then(reload),
    togglePin: (chat: ChatSummary) => update(chat.id, { pinned: !chat.pinned }).then(reload),
    archive: async (id: string) => {
      await update(id, { archived: true });
      setCurrent(c => (c === id ? null : c));
      reload();
    },
    restore: (id: string) => update(id, { archived: false }).then(() => Promise.all([reload(), reloadArchived()])),
    // For good: the chat and Pi's session file. Only archived chats.
    remove: (ids: string[]) =>
      Promise.allSettled(ids.map(id => api(`/ai-chat/chats/${id}`, undefined, 'DELETE'))).then(reloadArchived),
    showArchived: (show: boolean) => {
      showingArchived.current = show;
      return show ? reloadArchived() : setArchived(null);
    },
    setMode: (id: string, mode: Mode | '') => update(id, { mode }).then(reload),
    setWorkspace: (id: string, workspace: string) => update(id, { workspace }).then(reload),
    // A chat's folder is fixed once it has messages: another folder = another chat.
    createIn: async (workspace: string) => {
      const chat = await api<ChatSummary>('/ai-chat/chats', { title: '' });
      const placed = await update(chat.id, { workspace });
      setChats(list => [placed, ...list]);
      setCurrent(placed.id);
    },
    saveDraft: (id: string, draft: string) =>
      update(id, { draft }).then(saved => setChats(list => list.map(c => (c.id === saved.id ? { ...c, ...saved } : c)))),
  };
}

export type Chats = ReturnType<typeof useChats>;

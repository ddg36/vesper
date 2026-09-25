// Every Pi session of this OS account by the folder it ran in
// (/api/ai-chat/pi-sessions: headers only, never the conversation).
// Deleting one removes the file and its chat for good.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { onEvent } from '../../../../events';

export interface PiSession {
  file: string;
  started_at: string;
  modified: number;
  bytes: number;
  chat: { id: string; title: string; archived: boolean } | null;
}

export interface PiFolder {
  cwd: string;
  exists: boolean;
  sessions: PiSession[];
}

export interface SearchHit {
  file: string;
  cwd: string;
  entry_id: string;
  role: 'user' | 'assistant';
  snippet: string;
  timestamp: number;
}

/** Full-text search over every Pi session (debounced; under 2 characters = none). */
export function useSessionSearch(query: string) {
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  useEffect(() => {
    if (query.trim().length < 2) return setHits(null);
    let live = true;
    const timer = setTimeout(() => api<SearchHit[]>(`/ai-chat/pi-sessions/search?q=${encodeURIComponent(query.trim())}`).then(h => live && setHits(h), () => live && setHits([])), 250);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);
  return hits;
}

export function usePiSessions() {
  const [folders, setFolders] = useState<PiFolder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => api<PiFolder[]>('/ai-chat/pi-sessions').then(setFolders, e => setError(e.code));

  useEffect(() => {
    reload();
    return onEvent(event => {
      if ((event.type === 'chats_changed' && !event.draft_only) || event.type === 'open') reload();
    });
  }, []);

  return {
    folders,
    error,
    reload,
    remove: (file: string) => api('/ai-chat/pi-sessions', { file }, 'DELETE').then(reload, e => setError(e.code)),
  };
}

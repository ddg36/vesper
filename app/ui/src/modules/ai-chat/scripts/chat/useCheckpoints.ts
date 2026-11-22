// A chat's checkpoints (checkpoints.ts): which of the person's messages and
// which edit / write tool calls have one, what restoring it would change, and
// the restore itself (the whole folder, or only a tool's file).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { type Change, type Checkpoint, checkpointsOf, toolCheckpoints, reviewCheckpoints } from './checkpoints';
import type { Transcript } from './transcript';

export function useCheckpoints(chatId: string, transcript: Transcript) {
  const [list, setList] = useState<Checkpoint[]>([]);
  const base = `/ai-chat/chats/${encodeURIComponent(chatId)}/checkpoints`;
  const load = () => api<Checkpoint[]>(base).then(items => { setList(items); return items; }, () => { setList([]); return []; });
  // Refresh only for actual file-changing tools, never for conversational turns.
  const edits = useMemo(() => Object.entries(transcript.tools)
    .filter(([, tool]) => (tool.name === 'edit' || tool.name === 'write') && tool.status !== 'running')
    .map(([id]) => id).sort().join(','), [transcript.tools]);
  useEffect(() => { setList([]); load(); }, [chatId]);
  useEffect(() => { if (edits) load(); }, [chatId, edits]);
  // Only a new/edited user message changes checkpoint ownership.
  // Assistant tokens create new transcript arrays but do not change those links.
  let lastUser: (typeof transcript.messages)[number] | undefined;
  for (let i = transcript.messages.length - 1; i >= 0; i--) {
    if (transcript.messages[i].role === 'user') { lastUser = transcript.messages[i]; break; }
  }
  const byMessage = useMemo(() => checkpointsOf(transcript.messages.filter(m => m.role === 'user'), list),
    [chatId, list, lastUser]);
  const byTool = useMemo(() => toolCheckpoints(list), [list]);
  return {
    /** Every checkpoint (the Time Machine's line). */
    all: list,
    byMessage,
    byTool,
    /** A completed mutation turn can use the same history to review all touched files. */
    reviewIds: (ids: string[]) => ids.length ? load().then(items => reviewCheckpoints(ids, items)) : Promise.resolve([]),
    /** Only `path` when given (a tool's file). */
    changes: (id: string, path?: string) => api<Change[]>(`${base}/${id}/changes${path ? `?path=${encodeURIComponent(path)}` : ''}`),
    /** What a restore does, as a diff from now to then (`-` lost, `+` back); only `path` when given. */
    diff: (id: string, path?: string) => api<{ diff: string }>(`${base}/${id}/diff${path ? `?path=${encodeURIComponent(path)}` : ''}`).then(r => r.diff),
    /** Only `paths` when given; returns what changed and the checkpoint to undo it with (for the same paths). */
    /** The local model's review of what the turn after this checkpoint changed ("LGTM" when nothing is wrong). */
    review: (id: string, lang: string, tool_checkpoints: string[] = []) => api<{ review: string; empty?: boolean }>(`${base}/${id}/review`, { lang, tool_checkpoints }, 'POST'),
    /** The turn after this checkpoint written down on the project's memory page in the Wiki (Pi reads it before acting). */
    /** What the turn after this checkpoint changed: up to checkpoint `to` (the next turn's), or up to now. */
    turn: (id: string, to?: string) => api<{ diff: string }>(`${base}/${id}/turn${to ? `?to=${to}` : ''}`),
    remember: (id: string, lang: string, tool_checkpoints: string[] = [], request?: string) => api<{ saved: boolean; page?: string }>(`${base}/${id}/remember`, { lang, tool_checkpoints, request }, 'POST'),
    /** Only some hunks (their order in each file's diff), by file. */
    restoreHunks: (id: string, hunks: Record<string, number[]>) => api<{ changed: Change[]; undo: string }>(`${base}/${id}/restore`, { hunks }, 'POST').then(r => { load(); return r; }),
    restore: (id: string, paths: string[] = []) => api<{ changed: Change[]; undo: string }>(`${base}/${id}/restore`, { paths }, 'POST').then(r => { load(); return r; }),
  };
}

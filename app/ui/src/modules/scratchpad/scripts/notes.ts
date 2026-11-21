// Scratchpad state: the note list and the open note's blocks, on
// /api/scratchpad. Text is saved per block (debounced); structure changes
// (new, delete, type, move) right away. Another device's or Pi's change
// (`note_changed` by another session) reloads the note, keeping the text of
// the block being typed in.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, upload } from '../../../api';
import { onEvent } from '../../../events';
import { onNavigate, takeLink } from '../../../navigate';
import type { Block } from './blocks';

export type { Block } from './blocks';

export interface Note { id: string; title: string; icon: string | null; revision: number; updated_at: number }
export interface Run { block_id: string; ok: boolean; stdout: string; stderr: string; error: string | null; duration_ms: number | null }

type Change = { type?: string; text?: string; data?: Record<string, any> };

const TEXT_SAVE_MS = 500;
let me: Promise<string | null> | null = null;
/** This client's session id: its own changes need no reload. */
const mySession = () => (me ??= api<{ session_id: string }>('/auth/me').then(m => m.session_id, () => null));

/** Where an image block's file is served (the owner's session only). */
export const fileUrl = (fileId: string) => `/api/scratchpad/files/${fileId}`;

export const listNotes = (archived = false) => api<Note[]>(`/scratchpad/notes${archived ? '?archived=true' : ''}`);

/** "Send to scratchpad": markdown appended to a note (or a new one titled
 *  `title`), marked with the chat it came from. Resolves to the note id. */
export async function sendToNote(target: { noteId: string } | { title: string }, markdown: string, chatId: string, entryId?: string) {
  const noteId = 'noteId' in target ? target.noteId : (await api<Note>('/scratchpad/notes', { title: target.title })).id;
  await api(`/scratchpad/notes/${noteId}/blocks`, { markdown, source_chat_id: chatId, source_entry_id: entryId });
  return noteId;
}

/** "Send to PC" (the phone): the note becomes a new note on the linked PC, where Pi can read it. Resolves to its id. */
export async function sendNoteToPc(title: string, markdown: string) {
  if (!(await api<{ linked: boolean }>('/pc-link/status')).linked) throw new ApiError('pc.not_linked');
  const note = await api<Note>('/pc/scratchpad/notes', { title });
  await api(`/pc/scratchpad/notes/${note.id}/blocks`, { markdown });
  return note.id;
}

export function useNotes() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [archived, setArchived] = useState<Note[]>([]);
  const [showingArchived, setShowingArchived] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const reload = () => listNotes().then(list => {
    setNotes(list);
    setCurrent(c => {
      const linked = takeLink('scratchpad')?.id ?? c;
      return linked && list.some(n => n.id === linked) ? linked : list[0]?.id ?? null;
    });
  }, () => {});
  const reloadArchived = () => listNotes(true).then(setArchived, () => {});

  useEffect(() => {
    reload();
    const offLinks = onNavigate(link => { if (link.view === 'scratchpad' && link.id) reload(); });
    const offEvents = onEvent(async event => {
      if (event.type === 'open' || (event.type === 'note_changed' && event.by !== (await mySession()))) {
        reload();
        reloadArchived();
      }
      if (event.type === 'note_deleted') {
        reload();
        reloadArchived();
        setCurrent(c => c === event.note_id ? null : c);
      }
    });
    return () => { offLinks(); offEvents(); };
  }, []);
  // The open note is "this note" for Pi (notes.current).
  useEffect(() => {
    if (current) api('/scratchpad/current', { note_id: current }, 'PUT').catch(() => {});
  }, [current]);

  return {
    notes,
    archived,
    showingArchived,
    showArchived: (show: boolean) => {
      setShowingArchived(show);
      if (show) reloadArchived();
    },
    current,
    open: setCurrent,
    create: async () => {
      const note = await api<Note>('/scratchpad/notes', { title: '' });
      setNotes(list => [...list, note]);
      setCurrent(note.id);
    },
    setIcon: (id: string, icon: string) =>
      api<Note>(`/scratchpad/notes/${id}`, { icon }, 'PATCH').then(note => setNotes(list => list.map(n => (n.id === id ? note : n)))),
    rename: (id: string, title: string) =>
      api<Note>(`/scratchpad/notes/${id}`, { title }, 'PATCH').then(note => setNotes(list => list.map(n => (n.id === id ? note : n)))),
    archive: async (id: string) => {
      await api(`/scratchpad/notes/${id}`, { archived: true }, 'PATCH');
      setCurrent(c => (c === id ? null : c));
      reload();
      reloadArchived();
    },
    restore: async (id: string) => {
      await api(`/scratchpad/notes/${id}`, { archived: false }, 'PATCH');
      setArchived(list => list.filter(n => n.id !== id));
      reload();
    },
    deleteArchived: async (id: string) => {
      await api(`/scratchpad/notes/${id}`, undefined, 'DELETE');
      setArchived(list => list.filter(n => n.id !== id));
      reload();
    },
  };
}

export function useNote(noteId: string) {
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<Record<string, Run | 'running'>>({});
  const typing = useRef<string | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const unsaved = useRef(new Map<string, Change>());

  const load = (keepTyping = true) => api<{ blocks: Block[] }>(`/scratchpad/notes/${noteId}`).then(({ blocks: fresh }) => {
    setBlocks(local => fresh.map(b => (keepTyping && b.id === typing.current ? { ...b, text: local?.find(l => l.id === b.id)?.text ?? b.text } : b)));
    return fresh;
  }, err => { setError(err.code ?? String(err)); return null; });

  useEffect(() => {
    load();
    api<Run[]>(`/scratchpad/notes/${noteId}/runs`).then(list => setRuns(Object.fromEntries(list.map(r => [r.block_id, r]))), () => {});
    const off = onEvent(async event => {
      if (event.type === 'open' || (event.type === 'note_changed' && event.note_id === noteId && event.by !== (await mySession()))) load();
    });
    return () => {
      off();
      timers.current.forEach(t => clearTimeout(t));
    };
  }, [noteId]);

  const fail = (err: any) => setError(err.code ?? String(err));
  // One write at a time per note, in the order they were made: an edit and
  // the block made after it land in that order (the server's writes wait for
  // each other since store.rs takes its lock up front).
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const serial = <T,>(write: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(write, write);
    queue.current = run.catch(() => {});
    return run;
  };
  const patch = (id: string, change: Partial<Block> & { after?: string }) =>
    serial(() => api<Block>(`/scratchpad/blocks/${id}`, change, 'PATCH')).catch(fail);
  /** Takes the change still waiting for its pause, if any. */
  const takeUnsaved = (id: string) => {
    clearTimeout(timers.current.get(id));
    const change = unsaved.current.get(id);
    unsaved.current.delete(id);
    return change;
  };
  const save = (id: string) => {
    const change = takeUnsaved(id);
    return change && patch(id, change);
  };
  /** Local now, saved after a pause (typing: one save per burst). */
  const later = (id: string, change: Change) => {
    setBlocks(list => list?.map(b => (b.id === id ? { ...b, ...change } : b)) ?? null);
    clearTimeout(timers.current.get(id));
    unsaved.current.set(id, { ...unsaved.current.get(id), ...change });
    timers.current.set(id, setTimeout(() => save(id), TEXT_SAVE_MS));
  };

  return {
    blocks,
    error,
    typing,
    setText: (id: string, text: string) => later(id, { text }),
    /** A block's data (a table's cells), saved like text. */
    setData: (id: string, data: Record<string, any>) => later(id, { data }),
    /** Server undo / redo of the note's last action, from any device or Pi.
     *  Changes still waiting to be saved are saved first: they are the last action. */
    undo: async (redo = false) => {
      await Promise.all([...unsaved.current.keys()].map(save));
      await serial(() => api(`/scratchpad/notes/${noteId}/${redo ? 'redo' : 'undo'}`, {})).catch(fail);
      return load(false);
    },
    change: async (id: string, change: Change) => {
      const merged = { ...takeUnsaved(id), ...change };
      setBlocks(list => list?.map(b => (b.id === id ? { ...b, ...merged } : b)) ?? null);
      await patch(id, merged);
    },
    /** New block after `after` (null = at the end); resolves to it. */
    add: async (after: string | null, type = 'paragraph', text = '', data?: Record<string, any>) => {
      const blocks = [{ type, text, data }];
      const [block] = await serial(() => api<Block[]>(`/scratchpad/notes/${noteId}/blocks`, after === null ? { blocks } : { after, blocks }));
      setBlocks(list => {
        if (!list) return [block];
        const at = after === null ? list.length : list.findIndex(b => b.id === after) + 1;
        return [...list.slice(0, at), block, ...list.slice(at)];
      });
      return block;
    },
    /** Right after `after` (`''` = to the top). */
    move: async (id: string, after: string) => {
      setBlocks(list => {
        if (!list) return list;
        const moving = list.find(b => b.id === id);
        const rest = list.filter(b => b.id !== id);
        if (!moving) return list;
        const at = after === '' ? 0 : rest.findIndex(b => b.id === after) + 1;
        return [...rest.slice(0, at), moving, ...rest.slice(at)];
      });
      await patch(id, { ...takeUnsaved(id), after });
    },
    /** Markdown split into blocks by the server, after `after` (null = at the end). */
    insertMarkdown: async (after: string | null, markdown: string) => {
      const made = await serial(() => api<Block[]>(`/scratchpad/notes/${noteId}/blocks`, after === null ? { markdown } : { after, markdown })).catch(err => { fail(err); return [] as Block[]; });
      await load(false);
      return made;
    },
    remove: async (id: string) => {
      takeUnsaved(id);
      setBlocks(list => list?.filter(b => b.id !== id) ?? null);
      await serial(() => api(`/scratchpad/blocks/${id}`, undefined, 'DELETE')).catch(fail);
    },
    /** Turns a block into a bookmark of `url` (the server reads the page's title). */
    bookmark: (id: string, url: string) => {
      takeUnsaved(id);
      return serial(() => api<Block>(`/scratchpad/blocks/${id}/bookmark`, { url }))
        .then(block => setBlocks(list => list?.map(b => (b.id === id ? block : b)) ?? null), fail);
    },
    runs,
    /** Runs a code block (asks first: medium risk); its output replaces the last one. */
    run: async (id: string) => {
      await save(id);
      setRuns(r => ({ ...r, [id]: 'running' }));
      const result = await api<Run>(`/scratchpad/blocks/${id}/run`, {}).catch(err => { fail(err); return null; });
      setRuns(r => {
        const next = { ...r };
        if (result) next[id] = result; else delete next[id];
        return next;
      });
    },
    /** Writes the note to <workspace>/scratchpad/; resolves to the file path. */
    exportNote: () => api<{ path: string }>(`/scratchpad/notes/${noteId}/export`, {}).then(r => r.path),
    /** An image into the note; resolves to its file id. */
    uploadImage: (file: Blob) => upload<{ id: string }>(`/scratchpad/notes/${noteId}/files`, file).then(f => f.id),
  };
}

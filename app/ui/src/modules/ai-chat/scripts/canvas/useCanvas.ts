// The live Canvas of one chat. It opens when the model uses its `canvas`
// tool or writes a file under .vesper/canvas/, and follows its writes; the
// files are read and saved through vesper's Pi extension (control actions
// canvas-files / canvas-write, pi-extension/canvas.ts), and what the model
// asks the panel (look, console, pick) is answered with canvas-reply. An
// instruction given in the canvas shapes the next turn (canvas-turn: no
// thinking, the scope lock) and goes out as a message of the same chat.
// Canvas mode: the composer's canvas button opens it (a picker when the chat
// has several canvases or none), and right before each prompt `tell` says
// what the person has open (canvas-state) so the model hears of a change.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { socket } from '../chat/socket';
import { extOf, type CanvasFile, type Lines } from './files';
import { formatInstruction, proposalOf } from './instruct';
import { slugOf, starterOf } from './mode';
import { leaveChange, takeChange } from './suggest';

export interface LiveNote { id: string; path: string; lines: Lines; text: string; by: string }
export interface LiveCanvas {
  folder: string;
  files: CanvasFile[];
  proposals: { path: string; text: string }[];
  variants: { id: string; label: string; note: string; files: CanvasFile[] }[];
  brief: string;
  notes: LiveNote[];
  versions: VersionMeta[];
}
/** A saved state of the canvas (its files load when the person opens it). */
export interface VersionMeta { id: string; at: number; by: 'model' | 'you'; label?: string; message?: string }
export interface CanvasEntry { folder: string; name: string; files: number; updated: number }
/** What the model is doing on the canvas right now, for the panel's header. */
export interface Activity { kind: 'write' | 'edit' | 'read' | 'look' | 'console' | 'pick' | 'checkpoint'; file: string; width?: number }
export interface LiveRequest { id: string; action: 'look' | 'console' | 'pick'; width?: number; text?: string }
export interface LiveInstruction {
  path: string; lines: Lines | null; message: string; mode: 'edit' | 'suggest' | 'variants';
  locked?: boolean; think?: boolean; pick?: { tag: string; text: string } | null; sketch?: number[][] | null;
  attachment?: string | null; edited?: string[]; image?: string | null;
}

// The person types in the panel's editor: saved when they pause.
const SAVE_MS = 600;
const isCanvas = (path: unknown): path is string => typeof path === 'string' && /(^|\/)\.vesper\/canvas\/[^/]+\//.test(path.replace(/\\/g, '/'));

export function useCanvas(chatId: string, run: (command: Record<string, unknown>) => Promise<any>, send: (message: string, images: unknown[]) => Promise<unknown>) {
  const [canvas, setCanvas] = useState<LiveCanvas | null>(null);
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState<{ path: string; lines: Lines; note?: string } | null>(null);
  const [request, setRequest] = useState<LiveRequest | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);
  // What the person said when leaving suggestions: it goes with their next instruction.
  const [feedback, setFeedback] = useState<string[]>([]);
  const [picker, setPicker] = useState(false);
  const [canvases, setCanvases] = useState<CanvasEntry[]>([]);
  const [versionFiles, setVersionFiles] = useState<Record<string, CanvasFile[]>>({});
  const [activity, setActivity] = useState<Activity | null>(null);
  const [critiquing, setCritiquing] = useState(false);
  // Files the person took back from the model again and again: a line for the brief is offered.
  const [wish, setWish] = useState<string[]>([]);
  // A run of a canvas script (python, node, shell…), shown in the panel's console.
  const [output, setOutput] = useState<{ level: 'info' | 'log' | 'error'; text: string }[]>([]);
  // The file and lines the person is looking at, for the model's next note.
  const seen = useRef<{ file: string | null; lines: Lines | null; errors?: number }>({ file: null, lines: null });
  // A delayed canvas-list/files response must not reopen a dock the user closed.
  const navigation = useRef(0);
  const close = () => { navigation.current++; setOpen(false); setPicker(false); };
  const shown = useRef(false);
  shown.current = open && canvas !== null;
  const current = useRef<LiveCanvas | null>(null);
  current.current = canvas;
  const writes = useRef(new Map<string, string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const load = async (path: string, show = true) => {
    const next: LiveCanvas = await run({ type: 'canvas-files', path });
    const before = current.current?.folder === next.folder ? current.current : null;
    const files = next.files.map(f => ({ ...f, changed: Boolean(before && before.files.find(b => b.path === f.path)?.text !== f.text) }));
    setCanvas({ ...next, files });
    if (show) setOpen(true);
  };
  const refresh = () => (current.current ? load(current.current.folder, false) : Promise.resolve());
  const list = async (): Promise<CanvasEntry[]> => {
    const found: CanvasEntry[] = (await run({ type: 'canvas-list' })).canvases;
    setCanvases(found);
    return found;
  };
  const tell = () => {
    // No canvas has ever been opened in this chat: reporting the default
    // closed state is unnecessary, and the internal Pi control command must
    // never stand between an ordinary message and its prompt.
    if (!current.current && !shown.current && !seen.current.file) return Promise.resolve();
    // Canvas context is helpful, but it must never hold up a chat prompt.
    // Bound this control request locally; do not impose a timeout on all Pi RPCs.
    return Promise.race([
      run({ type: 'canvas-state', open: shown.current, folder: current.current?.folder, ...seen.current }).catch(() => {}),
      new Promise<void>(resolve => setTimeout(resolve, 1500)),
    ]).then(() => {});
  };

  useEffect(() => socket.on((message: any) => {
    if (message.type !== 'pi_event' || message.chat_id !== chatId) return;
    const ev = message.event;
    if (ev.type === 'extension_ui_request' && ev.method === 'setStatus' && ev.statusKey === 'vesper-canvas' && ev.statusText) {
      let e: any;
      try { e = JSON.parse(ev.statusText); } catch { return; }
      const path: string | undefined = e.path || current.current?.folder;
      if (e.action === 'focus') setFocus({ path: e.path, lines: e.lines, note: e.text || undefined });
      if (['look', 'console', 'pick'].includes(e.action)) {
        const answer = () => (path ? load(path) : Promise.resolve()).catch(() => {}).then(() => setRequest({ id: e.id, action: e.action, width: e.width, text: e.text }));
        // A hidden tab draws a 0×0 page: only a panel the person can see takes the picture.
        if (e.action !== 'look' || document.visibilityState === 'visible') answer();
        else addEventListener('visibilitychange', function once() {
          if (document.visibilityState !== 'visible') return;
          removeEventListener('visibilitychange', once);
          answer();
        });
      } else if (path) load(path, e.action !== 'note' || Boolean(current.current)).catch(() => {});
    }
    if (ev.type === 'tool_execution_start') {
      const file = String(ev.args?.path ?? '').split('/').pop() ?? '';
      if (['write', 'edit', 'read'].includes(ev.toolName) && isCanvas(ev.args?.path)) setActivity({ kind: ev.toolName, file });
      if (ev.toolName === 'canvas' && ['look', 'console', 'pick', 'checkpoint'].includes(ev.args?.action)) setActivity({ kind: ev.args.action, file, width: ev.args.width });
    }
    if (ev.type === 'agent_end') { setActivity(null); setCritiquing(false); }
    // Pi wrote a canvas file: the panel opens on it, or follows.
    if (ev.type === 'tool_execution_start' && (ev.toolName === 'write' || ev.toolName === 'edit') && isCanvas(ev.args?.path)) writes.current.set(ev.toolCallId, ev.args.path);
    if (ev.type === 'tool_execution_end' && writes.current.has(ev.toolCallId)) {
      const path = writes.current.get(ev.toolCallId)!;
      writes.current.delete(ev.toolCallId);
      if (!ev.isError) load(path).catch(() => {});
    }
  }), [chatId]);

  const write = (path: string, text: string) => run({ type: 'canvas-write', path, text });
  const remove = (path: string) => run({ type: 'canvas-write', path, delete: true });
  const fileOf = (path: string) => current.current?.files.find(f => f.path === path);
  const proposalOfFile = (path: string) => current.current?.proposals.find(p => p.path === path);

  return {
    canvas,
    open: open && canvas !== null,
    focus,
    request,
    notes: (canvas?.notes ?? []).filter(n => !dismissed.includes(n.id)),
    picker,
    canvases,
    close,
    // Async discovery must honor an explicit close, even if Pi replies later.
    toggle: async () => {
      if (shown.current || picker) { close(); return; }
      const token = ++navigation.current;
      if (current.current) { setPicker(false); setOpen(true); return; }
      const found = await list().catch(() => []);
      if (token !== navigation.current) return;
      if (found.length === 1) {
        try {
          await load(found[0].folder, false);
          if (token === navigation.current) setOpen(true);
        } catch { if (token === navigation.current) setPicker(true); }
      } else setPicker(true);
    },
    showPicker: () => { navigation.current++; setOpen(false); setPicker(true); list().catch(() => {}); },
    choose: async (folder: string) => {
      const token = ++navigation.current;
      setPicker(false);
      try {
        await load(folder, false);
        if (token === navigation.current) setOpen(true);
      } catch (error) {
        // A failed file load must not strand an empty dock indefinitely.
        if (token === navigation.current) setPicker(true);
        throw error;
      }
    },
    create: async (name: string) => {
      const token = ++navigation.current;
      const taken = (await list().catch(() => canvases)).map(c => c.name);
      if (token !== navigation.current) return;
      const slug = slugOf(name || `canvas ${taken.length + 1}`, taken);
      const folder = `.vesper/canvas/${slug}`;
      await write(`${folder}/index.html`, starterOf(name || slug));
      if (token !== navigation.current) return;
      setPicker(false);
      try {
        await load(folder, false);
        if (token === navigation.current) setOpen(true);
      } catch (error) {
        if (token === navigation.current) setPicker(true);
        throw error;
      }
    },
    seen: (s: { file: string | null; lines: Lines | null; errors: number }) => { seen.current = s; },
    tell,
    reply: (id: string, answer: object) => {
      setRequest(r => (r?.id === id ? null : r));
      // `to`, not `id`: the control channel keeps `id` for itself.
      run({ type: 'canvas-reply', to: id, ...answer }).catch(() => {});
    },
    // ponytail: typing in the panel is saved as a whole file each pause; a
    // model editing the same file meanwhile loses the race (merge if it matters).
    edit: (path: string, text: string) => {
      clearTimeout(timers.current.get(path));
      timers.current.set(path, setTimeout(() => write(path, text).catch(() => {}), SAVE_MS));
      setCanvas(c => c && { ...c, files: c.files.map(f => (f.path === path ? { ...f, text } : f)) });
    },
    take: async (path: string, index: number) => {
      const file = fileOf(path), proposal = proposalOfFile(path);
      if (!file || !proposal) return;
      const next = takeChange(file.text, proposal.text, index);
      await write(path, next);
      if (next === proposal.text) await remove(proposalOf(path));
      await refresh();
    },
    leave: async (path: string, index: number, reason: string) => {
      const file = fileOf(path), proposal = proposalOfFile(path);
      if (!file || !proposal) return;
      const smaller = leaveChange(file.text, proposal.text, index);
      await (smaller === file.text ? remove(proposalOf(path)) : write(proposalOf(path), smaller));
      if (reason) setFeedback(f => [...f, `I left one of your suggested changes in ${path}: ${reason}`]);
      await refresh();
    },
    takeAll: async (path: string) => {
      const proposal = proposalOfFile(path);
      if (!proposal) return;
      await write(path, proposal.text);
      await remove(proposalOf(path));
      await refresh();
    },
    leaveAll: async (path: string) => {
      await remove(proposalOf(path));
      await refresh();
    },
    // ponytail: a variant's images (data: URLs) are not copied back; text files are.
    keep: async (variant: { id: string; files: CanvasFile[] }) => {
      const folder = current.current?.folder;
      if (!folder) return;
      for (const f of variant.files.filter(f => !f.text.startsWith('data:'))) await write(f.path.replace(`${folder}.${variant.id}/`, `${folder}/`), f.text);
      await refresh();
    },
    setBrief: async (text: string) => {
      const folder = current.current?.folder;
      if (!folder) return;
      await (text ? write(`${folder}/BRIEF.md`, text) : remove(`${folder}/BRIEF.md`));
      await refresh();
    },
    dismiss: (note: { id: string }) => setDismissed(d => [...d, note.id]),
    activity,
    critiquing,
    wish,
    // Yes: the lines go to the end of BRIEF.md, which every canvas instruction carries.
    answerWish: async (lines: string | null) => {
      const folder = current.current?.folder;
      setWish([]);
      if (!folder || !lines) return;
      await write(`${folder}/BRIEF.md`, `${(current.current?.brief ?? '').trimEnd()}\n${lines}\n`.trimStart());
      await refresh();
    },
    output,
    // The same runner as a chat code block's Run (the chat's folder, a time limit).
    run: async (path: string) => {
      const file = fileOf(path);
      if (!file) return;
      setOutput([{ level: 'info', text: `▶ ${path.split('/').pop()}` }]);
      const r = await api<{ ok: boolean; stdout: string; stderr: string; error: string | null; duration_ms: number }>(
        `/ai-chat/chats/${chatId}/run`, { lang: extOf(path), code: file.text });
      const out = (text: string, level: 'log' | 'error') => text.split('\n').filter(Boolean).map(line => ({ level, text: line }));
      setOutput(o => [...o, ...out(r.stdout, 'log'), ...out(r.stderr, 'error'), ...(r.error ? [{ level: 'error' as const, text: r.error }] : []),
        { level: 'info', text: `${r.ok ? '✓' : '✗'} ${r.duration_ms} ms` }]);
    },
    // A review in margin notes: the model looks, reads the console, and changes nothing.
    critique: async () => {
      const path = seen.current.file ?? current.current?.folder;
      if (!path) return;
      setCritiquing(true);
      await tell();
      await send(`[canvas] · ${path} · critique\n\nLook at this page (375 and 1366 px wide) and read its console, then leave margin notes (canvas note) with the most useful, concrete improvements. Do not change any file.`, [])
        .catch(() => setCritiquing(false));
    },
    fixErrors: async (count: number) => {
      const path = seen.current.file ?? current.current?.folder;
      if (!path) return;
      await tell();
      await send(`[canvas] · ${path} · fix\n\nThe page's console shows ${count} error${count > 1 ? 's' : ''}: read them with canvas console, fix their cause, then look at the page again.`, []);
    },
    // History: a version's files load once, when the person opens it.
    versionFiles,
    viewVersion: async (id: string) => {
      const folder = current.current?.folder;
      if (!folder || versionFiles[id]) return;
      const { files } = await run({ type: 'canvas-version', folder, version: id });
      setVersionFiles(v => ({ ...v, [id]: files }));
    },
    checkpoint: async (label: string) => {
      const folder = current.current?.folder;
      if (!folder) return;
      await run({ type: 'canvas-checkpoint', folder, label });
      await refresh();
    },
    restore: async (id: string) => {
      const folder = current.current?.folder;
      if (!folder) return;
      const done = await run({ type: 'canvas-restore', folder, version: id });
      if (done?.keep?.length) setWish(done.keep);
      await refresh();
    },
    instruct: async (asked: LiveInstruction) => {
      const file = fileOf(asked.path);
      // ponytail: the turn's shape waits for the next run; a message that never
      // goes out leaves it for the one after (a turn id if that ever bites).
      await tell();
      await run({ type: 'canvas-turn', think: asked.think === true, lock: asked.locked && asked.lines ? { path: asked.path, ...asked.lines } : null }).catch(() => {});
      const images = asked.image ? [{ type: 'image', data: asked.image.split(',')[1], mimeType: /data:([^;]+)/.exec(asked.image)?.[1] ?? 'image/png' }] : [];
      const text = formatInstruction(asked, file && !file.text.startsWith('data:') ? file.text : null, current.current?.brief ?? '');
      await send(feedback.length ? `${text}\n\n${feedback.join('\n')}` : text, images);
      setFeedback([]);
    },
  };
}

export type Live = ReturnType<typeof useCanvas>;

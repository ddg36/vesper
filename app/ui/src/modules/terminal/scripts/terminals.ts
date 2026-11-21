// One shared PTY session store for the full Terminal tab AND embedded chat
// panels. Both views attach to the same backend sessions; neither owns or
// closes a shell merely because its component unmounted.
import { useEffect, useState } from 'preact/hooks';
import { ModuleSocket } from '../../../socket';

export const socket = new ModuleSocket('/api/terminal/ws');

export interface TermInfo {
  id: string;
  title: string;
  mission: string;
  next_action: string;
  parent_id: string | null;
  state: 'running' | 'exited';
  exit_code: number | null;
  cwd: string;
}

export interface TermRecord {
  id: string;
  parent_id: string | null;
  title: string;
  cwd: string;
  mission: string;
  next_action: string;
  status: 'exited' | 'closed' | 'interrupted';
  exit_code: number | null;
  created_at: number;
  ended_at: number | null;
}
export interface TermDetails { title: string; mission: string; next_action: string }

const PASTE_ON = '\x1b[?2004h';
interface Sink { write(data: string): void; reset(): void }
const sinks = new Map<string, Set<Sink>>();
const scrollback = new Map<string, string>();
const SCROLLBACK_MAX = 256 * 1024;

function deliver(id: string, data: string, reset = false) {
  const previous = reset ? '' : scrollback.get(id) ?? '';
  const combined = previous + data;
  scrollback.set(id, combined.length > SCROLLBACK_MAX ? combined.slice(-SCROLLBACK_MAX) : combined);
  for (const sink of sinks.get(id) ?? []) {
    if (reset) sink.reset();
    if (data) sink.write(data);
  }
}

/** Many views may display one PTY: do not steal its output sink. */
export function registerSink(id: string, sink: Sink): () => void {
  const receivers = sinks.get(id) ?? new Set<Sink>();
  receivers.add(sink);
  sinks.set(id, receivers);
  const previous = scrollback.get(id);
  if (previous) sink.write(previous);
  return () => {
    receivers.delete(sink);
    if (!receivers.size) sinks.delete(id);
  };
}

type State = { sessions: TermInfo[]; active: string | null; online: boolean; error: string | null };
let state: State = { sessions: [], active: null, online: false, error: null };
const subscribers = new Set<(value: State) => void>();
const publish = (update: Partial<State>) => {
  state = { ...state, ...update };
  for (const listener of subscribers) listener(state);
};
const upsert = (info: TermInfo) => publish({ sessions: state.sessions.some(s => s.id === info.id)
  ? state.sessions.map(s => s.id === info.id ? info : s) : [...state.sessions, info] });
const remove = (id: string) => {
  sinks.delete(id);
  scrollback.delete(id);
  const remaining = state.sessions.filter(s => s.id !== id);
  publish({ sessions: remaining, active: state.active === id ? remaining[remaining.length - 1]?.id ?? null : state.active });
};
const fail = (err: any) => publish({ error: err?.code ?? String(err) });
const create = () => socket.request({ type: 'create' }).catch(fail);

/** Open a new PTY with a suggested command typed but not executed. */
const createWith = (text: string) => socket.request({ type: 'create' }).then(reply => {
  const id = reply.session.id;
  const typed = text.replace(/\x1b/g, '').replace(/\n+$/, '');
  const type = (data: string) => socket.send({ type: 'input', session_id: id, data });
  if (!typed.includes('\n')) return type(typed);
  let seen = reply.output ?? '';
  let finished = false;
  let late: ReturnType<typeof setTimeout>;
  const off = socket.on(m => { if (m.type === 'output' && m.session_id === id && (seen += m.data).includes(PASTE_ON)) paste(true); });
  const paste = (on: boolean) => {
    if (finished) return;
    finished = true;
    off();
    clearTimeout(late);
    type(on ? `\x1b[200~${typed}\x1b[201~` : typed.replace(/\n+/g, '; '));
  };
  late = setTimeout(() => paste(false), 3000);
  if (seen.includes(PASTE_ON)) paste(true);
}).catch(fail);

let started = false;
function start() {
  if (started) return;
  started = true;
  socket.on(async message => {
    switch (message.type) {
      case 'open': {
        publish({ online: true, error: null });
        try {
          const { sessions: live } = await socket.request({ type: 'list' });
          const known: TermInfo[] = live ?? [];
          const ids = new Set(known.map(s => s.id));
          for (const id of [...scrollback.keys()]) if (!ids.has(id)) scrollback.delete(id);
          publish({ sessions: known, active: ids.has(state.active ?? '') ? state.active : known[known.length - 1]?.id ?? null });
          if (!known.length) return create();
          for (const session of known) socket.send({ type: 'attach', session_id: session.id });
        } catch (err) { fail(err); }
        return;
      }
      case 'closed':
        if (message.session_id) remove(message.session_id);
        else publish({ online: false });
        return;
      case 'created':
      case 'attached':
        upsert(message.session);
        deliver(message.session.id, message.output ?? '', true);
        if (message.type === 'created') publish({ active: message.session.id });
        else if (!state.active) publish({ active: message.session.id });
        return;
      case 'output': return deliver(message.session_id, message.data);
      case 'session_updated': return upsert(message.session);
      case 'exit': return publish({ sessions: state.sessions.map(s => s.id === message.session_id ? { ...s, state: 'exited', exit_code: message.exit_code } : s) });
      case 'lagged': return socket.send({ type: 'attach', session_id: message.session_id });
      case 'error': return publish({ error: message.error });
    }
  });
  socket.connect();
}

/** A shared subscription: safe in Chat's embedded panel and the Terminal tab. */
export function useTerminals() {
  const [snapshot, setSnapshot] = useState<State>(state);
  useEffect(() => {
    subscribers.add(setSnapshot);
    start();
    setSnapshot(state);
    return () => { subscribers.delete(setSnapshot); };
  }, []);

  return {
    ...snapshot,
    select: (id: string) => publish({ active: id }),
    create,
    createWith,
    close: (id: string) => socket.request({ type: 'close', session_id: id }).catch(fail),
    update: (id: string, details: TermDetails) => socket.request({ type: 'update', session_id: id, ...details }).catch(fail),
    history: (): Promise<TermRecord[]> => socket.request({ type: 'history', limit: 50 }).then(reply => reply.sessions),
    restore: (recordId: string) => socket.request({ type: 'restore', record_id: recordId }).catch(fail),
    input: (id: string, data: string) => socket.send({ type: 'input', session_id: id, data }),
    resize: (id: string, cols: number, rows: number) => socket.send({ type: 'resize', session_id: id, cols, rows }),
  };
}

export type Terminals = ReturnType<typeof useTerminals>;

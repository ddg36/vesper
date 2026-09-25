// Terminal sessions over /api/terminal/ws (protocol at the top of
// crate/src/features/terminal/mod.rs, this module's Rust mirror). Sessions
// live in the server: on every (re)connect the list is attached again with
// its scrollback.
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

/** A `terminal_sessions` record: an ended session that can be reopened. */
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

/** Where a session's output goes: the xterm instance of its pane. */
interface Sink { write(data: string): void; reset(): void }
const sinks = new Map<string, Sink>();
const pending = new Map<string, string>();

function deliver(id: string, data: string, reset = false) {
  const sink = sinks.get(id);
  if (!sink) {
    pending.set(id, (reset ? '' : pending.get(id) ?? '') + data);
    return;
  }
  if (reset) sink.reset();
  sink.write(data);
}

/** A pane registers its xterm; output that arrived earlier is flushed. */
export function registerSink(id: string, sink: Sink): () => void {
  sinks.set(id, sink);
  const early = pending.get(id);
  pending.delete(id);
  if (early) sink.write(early);
  return () => sinks.delete(id);
}

export function useTerminals() {
  const [sessions, setSessions] = useState<TermInfo[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upsert = (info: TermInfo) => setSessions(list => (list.some(s => s.id === info.id) ? list.map(s => (s.id === info.id ? info : s)) : [...list, info]));
  const remove = (id: string) => {
    sinks.delete(id);
    pending.delete(id);
    setSessions(list => {
      const next = list.filter(s => s.id !== id);
      setActive(current => (current === id ? next[next.length - 1]?.id ?? null : current));
      return next;
    });
  };
  const fail = (err: any) => setError(err?.code ?? String(err));
  const create = () => socket.request({ type: 'create' }).catch(fail);

  useEffect(() => {
    const off = socket.on(async message => {
      switch (message.type) {
        case 'open': {
          setOnline(true);
          const { sessions: live } = await socket.request({ type: 'list' });
          // Sessions end with the vesper process: forget the ones it no longer has.
          setSessions(list => list.filter(s => live.some((l: TermInfo) => l.id === s.id)));
          if (!live.length) return create();
          for (const s of live) socket.send({ type: 'attach', session_id: s.id });
          return;
        }
        case 'closed':
          if (message.session_id) remove(message.session_id);
          else setOnline(false);
          return;
        case 'created':
        case 'attached':
          upsert(message.session);
          deliver(message.session.id, message.output, true);
          if (message.type === 'created') setActive(message.session.id);
          else setActive(current => current ?? message.session.id);
          return;
        case 'output':
          return deliver(message.session_id, message.data);
        case 'session_updated':
          return upsert(message.session);
        case 'exit':
          return setSessions(list => list.map(s => (s.id === message.session_id ? { ...s, state: 'exited', exit_code: message.exit_code } : s)));
        case 'lagged':
          return socket.send({ type: 'attach', session_id: message.session_id });
        case 'error':
          return setError(message.error);
      }
    });
    socket.connect();
    return off;
  }, []);

  return {
    sessions,
    active,
    online,
    error,
    select: setActive,
    create,
    close: (id: string) => socket.request({ type: 'close', session_id: id }).catch(fail),
    update: (id: string, details: TermDetails) => socket.request({ type: 'update', session_id: id, ...details }).catch(fail),
    history: (): Promise<TermRecord[]> => socket.request({ type: 'history', limit: 50 }).then(reply => reply.sessions),
    restore: (recordId: string) => socket.request({ type: 'restore', record_id: recordId }).catch(fail),
    input: (id: string, data: string) => socket.send({ type: 'input', session_id: id, data }),
    resize: (id: string, cols: number, rows: number) => socket.send({ type: 'resize', session_id: id, cols, rows }),
  };
}

export type Terminals = ReturnType<typeof useTerminals>;

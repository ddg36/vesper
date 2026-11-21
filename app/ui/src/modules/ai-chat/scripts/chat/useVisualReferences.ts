import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError } from '../../../../api';
import { onEvent } from '../../../../events';
import {
  appendVersion, applyVisualSent, createReference, currentVersion, loadVisualReferences,
  restoreVersion, sameVisual, storeVisualReferences, visualMessage, hasAnnotations, visibleVersion,
  type VisualInput, type VisualReference, type VisualSent,
} from './visualReferences.ts';
import { loadSharedVisualReferences, storeSharedVisualReferences } from './visualRemote.ts';

const settingKey = (chatId: string, key: string) => `vesper.chat.visual.${key}.${chatId}`;
function preference(chatId: string, setting: string, fallback: boolean) {
  try { const v = localStorage.getItem(settingKey(chatId, setting)); return v == null ? fallback : v === 'true'; }
  catch { return fallback; }
}

/** Server-side chat state is authoritative. IndexedDB is a migration source and local cache. */
export function useVisualReferences(chatId: string) {
  const [refs, setRefs] = useState<VisualReference[]>([]);
  const refsRef = useRef<VisualReference[]>([]);
  const chain = useRef<Promise<void>>(Promise.resolve());
  // Each mounted chat gets its own revision and pending-write counter.
  const activeSession = useRef({ chat: chatId, revision: 0, pending: 0, conflicted: false, localOnly: false });
  const [ready, setReady] = useState(false);
  const [localMode, setLocalMode] = useState(false);
  const [error, setError] = useState('');
  const [enabled, setEnabled] = useState(() => preference(chatId, 'enabled', false));
  const [resend, setResend] = useState(() => preference(chatId, 'resend', true));

  useEffect(() => {
    let alive = true;
    let initialized = false;
    const session = { chat: chatId, revision: 0, pending: 0, conflicted: false, localOnly: false };
    activeSession.current = session;
    chain.current = Promise.resolve();
    refsRef.current = []; setRefs([]); setReady(false); setLocalMode(false); setError('');
    setEnabled(preference(chatId, 'enabled', false));
    setResend(preference(chatId, 'resend', true));

    (async () => {
      let shared;
      try { shared = await loadSharedVisualReferences(chatId); }
      catch (err) {
        // An older running backend has not loaded the new route yet. Keep the
        // existing local workflow usable until it is rebuilt and reloaded.
        if (!(err instanceof ApiError) || !['backend.unreachable', 'visual.route_unavailable'].includes(err.code)) throw err;
        const local = await loadVisualReferences(chatId);
        if (!alive) return;
        session.localOnly = true;
        refsRef.current = local; setRefs(local); setLocalMode(true);
        initialized = true; setReady(true);
        return;
      }
      // First launch after upgrading: import this browser's previous local
      // references. If another device saved first, take the server's copy.
      if (shared.revision === 0) {
        const local = await loadVisualReferences(chatId).catch(() => []);
        if (local.length) {
          try {
            const saved = await storeSharedVisualReferences(chatId, 0, local);
            shared = { revision: saved.revision, refs: local };
          } catch (err) {
            if (!(err instanceof ApiError) || err.code !== 'visual.revision_conflict') throw err;
            shared = await loadSharedVisualReferences(chatId);
          }
        }
      }
      if (!alive) return;
      session.revision = shared.revision;
      refsRef.current = shared.refs; setRefs(shared.refs);
      initialized = true; setReady(true);
      void storeVisualReferences(chatId, shared.refs).catch(() => {});
    })().catch(err => {
      if (alive) { initialized = true; setReady(true); setError(String(err?.message ?? err)); }
    });

    // Any device can wake this chat via SSE; a reconnect also rechecks it.
    // A delayed fetch must never replace an edit still being persisted here.
    const unsubscribe = onEvent(event => {
      if (!initialized || !alive || session.pending || session.conflicted || session.localOnly) return;
      if (event.type !== 'open' && !(event.type === 'visual_references_changed' && event.chat_id === chatId)) return;
      void loadSharedVisualReferences(chatId).then(shared => {
        if (!alive || activeSession.current !== session || session.pending || session.conflicted || shared.revision <= session.revision) return;
        session.revision = shared.revision;
        refsRef.current = shared.refs; setRefs(shared.refs); setError('');
        void storeVisualReferences(chatId, shared.refs).catch(() => {});
      }).catch(() => {});
    });
    return () => { alive = false; unsubscribe(); };
  }, [chatId]);

  const commit = (update: (refs: VisualReference[]) => VisualReference[]) => {
    const session = activeSession.current;
    if (!ready || session.chat !== chatId || error)
      return Promise.reject(Error(error || 'Visual references not loaded'));
    const next = update(refsRef.current);
    if (next === refsRef.current) return Promise.resolve();
    refsRef.current = next; setRefs(next);
    session.pending++;
    // Serializing CAS writes prevents in-tab reordering; the server rejects
    // a stale device instead of silently overwriting newer references.
    const write = chain.current.then(async () => {
      if (session.localOnly) return storeVisualReferences(chatId, next);
      const saved = await storeSharedVisualReferences(chatId, session.revision, next);
      session.revision = saved.revision;
      await storeVisualReferences(chatId, next).catch(() => {});
    });
    chain.current = write;
    return write.catch(err => {
      if (activeSession.current === session) {
        session.conflicted = true;
        setError(String(err?.message ?? err));
      }
      throw err;
    }).finally(() => { session.pending--; });
  };

  const add = async (name: string, input: VisualInput) => {
    const ref = createReference(name, input);
    await commit(list => [...list, ref]);
    return ref;
  };
  const saveEdit = async (id: string, input: VisualInput, purpose: 'edit'|'annotation', expectedVersion?: number) => {
    const original = refsRef.current.find(r => r.id === id);
    if (!original) throw Error('Reference missing');
    if (expectedVersion !== undefined && original.current !== expectedVersion)
      throw Error('visual.stale_edit');
    if (await sameVisual(visibleVersion(original), input)) return false;
    await commit(list => list.map(r => {
      if (r.id !== id) return r;
      // Detect a concurrent edit between the pixel comparison and the save.
      if (expectedVersion !== undefined && r.current !== expectedVersion) throw Error('visual.stale_edit');
      return appendVersion(r, input, purpose);
    }));
    return true;
  };
  const replace = async (id: string, input: VisualInput) => {
    const original = refsRef.current.find(r => r.id === id);
    if (!original) throw Error('Reference missing');
    if (await sameVisual(currentVersion(original), input)) return false;
    await commit(list => list.map(r => r.id === id ? appendVersion(r, input, 'replace') : r));
    return true;
  };
  const restore = (id: string, number: number) => commit(list =>
    list.map(r => r.id === id ? restoreVersion(r, number) : r));
  const remove = (id: string) => commit(list => list.flatMap(r => {
    if (r.id !== id) return [r];
    // Forget image data immediately. Only the id/name survive until Pi learns
    // that a previously shared reference has been deleted.
    return r.sent && r.sentActive !== false
      ? [{ ...r, active: false, removed: true, versions: [] }] : [];
  }));
  const rename = (id: string, name: string) => commit(list => list.map(r =>
    r.id === id ? { ...r, name: name.slice(0, 200) } : r));
  const toggle = (id: string) => commit(list => list.map(r =>
    r.id === id ? { ...r, active: !r.active } : r));
  const toggleAnnotations = (id: string) => commit(list => list.map(r =>
    r.id === id && hasAnnotations(r) ? { ...r, annotationsVisible: r.annotationsVisible === false } : r));

  /** Explicit recovery discards an unsaved optimistic snapshot, never silently. */
  const reload = async () => {
    const session = activeSession.current;
    await chain.current.catch(() => {});
    let shared = await loadSharedVisualReferences(chatId);
    if (activeSession.current !== session) return;
    if (session.localOnly && shared.revision === 0 && refsRef.current.length) {
      const saved = await storeSharedVisualReferences(chatId, 0, refsRef.current);
      shared = { revision: saved.revision, refs: refsRef.current };
    }
    session.revision = shared.revision;
    session.conflicted = false;
    session.localOnly = false; setLocalMode(false);
    refsRef.current = shared.refs; setRefs(shared.refs); setError('');
    chain.current = Promise.resolve();
    void storeVisualReferences(chatId, shared.refs).catch(() => {});
  };
  const build = () => visualMessage(refsRef.current, resend);
  const flush = () => chain.current;
  const markSent = (versions: VisualSent[]) => commit(list => applyVisualSent(list, versions));
  const setMode = (value: boolean) => {
    setEnabled(value);
    try { localStorage.setItem(settingKey(chatId, 'enabled'), String(value)); } catch {}
  };
  const setResendImages = (value: boolean) => {
    setResend(value);
    try { localStorage.setItem(settingKey(chatId, 'resend'), String(value)); } catch {}
  };

  return {
    refs, ready, localMode, error, enabled, resend, setMode, setResendImages,
    add, saveEdit, replace, restore, remove, rename, toggle, toggleAnnotations, reload, build, flush, markSent,
  };
}

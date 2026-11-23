// One attached chat: Pi state, transcript, open Pi dialogs and the status
// lines Pi extensions publish (setStatus), plus the commands the view needs.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { socket } from './socket';
import { applyEvent, emptyTranscript, fromEntries, keepLive, measuredCompactionAfter, withLive, type Transcript } from './transcript';
import { chatLocalBudget } from './thinking';
import { QueuedAttachments } from './queuedAttachments';
import { historyConfirmed, historyWithFallback, retryableAttachFailure, type HistorySnapshot } from './historyRecovery';
import { compactStreamEvents } from './streamBatch.ts';
import { applyPiExtensionUi, emptyPiExtensionUi } from './piExtensionUi.ts';

const DIALOG_METHODS = ['select', 'confirm', 'input', 'editor'];

/** onEditorText: Pi (or an extension) puts text in the composer (`set_editor_text`). */
/** Models whose server was once seen armed (llama.cpp's reasoning control). A new chat's first
 *  turn arms before the view listens to it, so its thinking could not be ended without this. */
const ARMED = 'vesper.reasoning.armed';
const armedModels = new Set<string>((() => { try { return JSON.parse(localStorage.getItem(ARMED) ?? '[]'); } catch { return []; } })());

export function useChat(chatId: string, onEditorText?: (text: string) => void) {
 const [transcript, setTranscript] = useState<Transcript>(emptyTranscript);
 const [piState, setPiState] = useState<any>(null);
 const [reasoningBackend, setReasoningBackend] = useState<'llama.cpp' | 'api' | 'none' | null>(null);
 const [reasoningBudget, setReasoningBudget] = useState<number | null>(null);
 const [reasoningLevels, setReasoningLevels] = useState<string[]>([]);
 const [reasoningSelectedLevel, setReasoningSelectedLevel] = useState<string | null>(null);
 const [dialogs, setDialogs] = useState<any[]>([]);
 const [extensionUi, setExtensionUi] = useState(emptyPiExtensionUi);
 const status = extensionUi.statuses;
 const [error, setError] = useState<string | null>(null);
 // Do not mistake a not-yet-loaded conversation for an empty new chat.
 const [historyReady, setHistoryReady] = useState(false);
 const reload = useRef<() => Promise<void>>(async () => {});
 const retryHistory = useRef<() => Promise<void>>(async () => {});
 const editorText = useRef(onEditorText);
 editorText.current = onEditorText;
 const regenerating = useRef(false);

 // --- BATCHING: Pi sends text_delta/thinking_delta per token -> 50+ setState/s = main thread blocked
 // We queue events and flush once per animation frame (~60fps max) merging all deltas.
 const pendingEvents = useRef<any[]>([]);
 const raf = useRef<number | null>(null);
 const flushPending = useRef<() => void>(() => {});
 flushPending.current = () => {
 if (pendingEvents.current.length) {
 const batch = compactStreamEvents(pendingEvents.current.splice(0));
 setTranscript(t => batch.reduce((acc, ev) => applyEvent(acc, ev, ev.receivedAt), t));
 }
 raf.current = null;
 };
 const scheduleEvent = (ev: any) => {
 pendingEvents.current.push(ev);
 if (raf.current === null) {
 raf.current = requestAnimationFrame(() => flushPending.current()) as unknown as number;
 }
 };

 // Plugins may publish live widgets/statuses per token. Bound this to 4 Hz
 // so installing a Pi TPS visualizer cannot reintroduce input-box latency.
 const extensionUiPending = useRef<any[]>([]);
 const extensionUiTimer = useRef<number | null>(null);
 const flushExtensionUi = useRef<() => void>(() => {});
 flushExtensionUi.current = () => {
   extensionUiTimer.current = null;
   const queued = extensionUiPending.current.splice(0);
   if (queued.length) setExtensionUi(ui => queued.reduce(applyPiExtensionUi, ui));
 };
 const cancelExtensionUi = () => {
   if (extensionUiTimer.current !== null) window.clearTimeout(extensionUiTimer.current);
   extensionUiTimer.current = null;
   extensionUiPending.current = [];
 };
 const scheduleExtensionUi = (event: any) => {
   // Collapse unbounded plugin chatter into its latest status or widget per key.
   const key = event.method + ':' + (event.statusKey ?? event.widgetKey ?? '');
   const existing = extensionUiPending.current.findIndex(e =>
     e.method + ':' + (e.statusKey ?? e.widgetKey ?? '') === key);
   if (existing >= 0) extensionUiPending.current[existing] = event;
   else if (extensionUiPending.current.length < 64) extensionUiPending.current.push(event);
   if (extensionUiTimer.current === null) {
     extensionUiTimer.current = window.setTimeout(() => flushExtensionUi.current(), 250);
   }
 };

 useEffect(() => {
 cancelExtensionUi();
 setExtensionUi(emptyPiExtensionUi());
 const attach = () => socket.send({ type: 'attach', chat_id: chatId });
 const onEvent = (event: any) => {
 if (event.type === 'extension_ui_request') {
 if (event.method === 'set_editor_text') {
 if (!regenerating.current) editorText.current?.(event.text?? '');
 return;
 }
 if (DIALOG_METHODS.includes(event.method)) setDialogs(open => [...open.filter(d => d.id!== event.id), event]);
 else if ((event.method === 'setStatus' && !String(event.statusKey ?? '').startsWith('vesper-'))
   || event.method === 'setWidget') scheduleExtensionUi(event);
 else setExtensionUi(ui => applyPiExtensionUi(ui, event));
 return;
 }
 if (event.type === 'vesper_dialog_closed') setDialogs(open => open.filter(d => d.id!== event.id));
 if (event.type === 'vesper_process_exit') {
   setDialogs([]);
   cancelExtensionUi();
   setExtensionUi(emptyPiExtensionUi());
 }
 const receivedAt = Date.now();
 // Retain events for reconciling a later history snapshot, but ALSO render
 // them immediately. A slow get_entries RPC must never freeze a live chat.
 if (buffer) buffer.push(event);
 // Batch transcript updates to avoid blocking tab switch
 if (event.type === 'message_update' || event.type === 'tool_execution_update' || event.type === 'bash_execution_update') {
 scheduleEvent({ ...event, receivedAt });
 } else {
 // Critical state changes (agent_start/settled) go immediate + flush pending first
 if (pendingEvents.current.length) {
 // flush pending sync before critical event to keep order
 const batch = compactStreamEvents(pendingEvents.current.splice(0));
 if (raf.current!== null) { cancelAnimationFrame(raf.current); raf.current = null; }
 setTranscript(t => {
 const afterBatch = batch.reduce((acc, ev) => applyEvent(acc, ev, ev.receivedAt), t);
 return applyEvent(afterBatch, event, receivedAt);
 });
 } else {
 setTranscript(t => applyEvent(t, event, receivedAt));
 }
 }
 if ((event.type === 'agent_end' && event.willRetry !== true)
     || event.type === 'agent_settled') {
   // Terminal Pi events are authoritative, even without an extension event.
   void load(false).catch(err => setError(err?.code ?? String(err)));
 } else if (event.type === 'compaction_end') {
   // Compaction may finish DURING an active turn. Preserve Pi's busy state.
   void load().catch(err => setError(err?.code ?? String(err)));
   // Pi's saved compaction entry reports tokensBefore, not always tokensAfter.
   // Read measured post-compaction usage once; never invent a reduction percentage.
   if (event.aborted !== true) {
     void socket.command(chatId, { type: 'get_session_stats' }).then((stats: any) => {
       if (disposed || typeof stats?.contextUsage?.tokens !== 'number') return;
       setTranscript(prev => prev.lastCompaction?.endedAt === receivedAt
         ? measuredCompactionAfter(prev, stats.contextUsage.tokens) : prev);
     }).catch(() => {});
   }
 }
 };
 // A chat can have a valid session file even if Pi has not started. File
 // history is shown immediately; Pi's active branch can refine it later.
 // The socket's get_entries may time out during cold starts or tab switches.
 let buffer: any[] | null = [];
 let latestHistory: HistorySnapshot | null = null;
 let loads = 0;
 let fileLoads = 0;
 let fromPi = false;
 let historyResolved = false;
 let attached = false;
 let disposed = false;
 const filePath = `/ai-chat/chats/${chatId}/entries`;
 const commit = ({ entries, leafId }: HistorySnapshot, busy?: boolean) => {
   if (disposed) return;
   historyResolved = true;
   latestHistory = { entries, leafId };
   const live = buffer ?? [];
   setTranscript(prev => withLive(keepLive(fromEntries(entries, leafId, busy ?? prev.busy), prev), live));
   setHistoryReady(true);
 };
 const readFile = async (busy?: boolean, force = false): Promise<HistorySnapshot> => {
   const mine = ++fileLoads;
   const snapshot = await api<HistorySnapshot>(filePath);
   if (disposed) return snapshot;
   // Before attach, an empty saved file may simply mean the chat's session
   // has not been bound yet; it must NOT be called an empty conversation.
   const confirmed = historyConfirmed(snapshot, attached);
   // A stale read made before attach must not overwrite a newer session
   // binding, and no file read can replace Pi's active branch.
   if (confirmed && mine === fileLoads && (!fromPi || force)) commit(snapshot, busy);
   return snapshot;
 };
 void readFile().catch(() => {
   // The Pi attach/recovery will retry. Never treat a failed file read as
   // an empty session, and never swallow BOTH sources' failure.
 });
 const load = async (busy?: boolean) => {
   const mine = ++loads;
   buffer ??= [];
   try {
     const { snapshot, source } = await historyWithFallback(
       () => socket.command(chatId, { type: 'get_entries' }),
       () => api<HistorySnapshot>(filePath),
     );
     if (disposed || mine !== loads) return;
     if (source === 'pi') fromPi = true;
     else ++fileLoads; // Invalidate older in-flight file reads.
     commit(snapshot, busy);
     setError(null);
   } catch (error) {
     // A previously rendered history remains usable even when Pi or SQLite
     // is slow. Repeatedly switching chats must never be the recovery action.
     if (!historyResolved && !disposed && mine === loads) throw error;
   } finally {
     if (mine === loads) {
       buffer = null;
       // Events were already rendered while the history was pending.
       // The successful snapshot replays them only for reconciliation.
     }
   }
 };
 reload.current = () => load();
 retryHistory.current = async () => {
   try {
     // A manual retry should never wait for the 20-second Pi RPC timeout.
     const snapshot = await readFile(undefined, true);
     if (historyConfirmed(snapshot, attached)) {
       if (!disposed) setError(null);
     } else attach(); // The session is not bound yet: retry its attachment.
   } catch (err: any) {
     if (!disposed) setError(err?.code ?? String(err));
     throw err;
   }
 };
 // SQLite can briefly reject a chat's session binding during concurrent
 // writes. Reattach this chat automatically instead of requiring two clicks.
 // Only attachment failures are retried; command errors are not replayed.
 let attachRetries = 0;
 let retryTimer: number | null = null;
 const cancelRetry = () => {
   if (retryTimer !== null) window.clearTimeout(retryTimer);
   retryTimer = null;
 };
 const retryAttach = () => {
   if (disposed || retryTimer !== null || attachRetries >= 4) return;
   const delay = [750, 1500, 3000, 6000][attachRetries++];
   retryTimer = window.setTimeout(() => { retryTimer = null; if (!disposed) attach(); }, delay);
 };
 const off = socket.on(async message => {
 if (message.type === 'open') return attach();
 if (message.type === 'closed') {
   cancelRetry();
   setError('ws.closed'); // Do not leave a silent Thinking indicator on disconnect.
   return;
 }
 if (message.chat_id!== chatId) return;
 if (message.type === 'attached') {
 attached = true;
 cancelRetry();
 attachRetries = 0;
 setError(null);
 setPiState(message.state);
 setDialogs(message.dialogs);
 cancelExtensionUi();
 // Rehydrate plugin UI emitted on Pi startup before the browser attached.
 // Statuses/widgets/title are stateful; notifications are not replayed.
 setExtensionUi((Array.isArray(message.extension_ui) ? message.extension_ui : [])
   .reduce(applyPiExtensionUi, emptyPiExtensionUi()));
 // Rehydrate the running turn from Rust, not from this page's former
 // WebSocket. A reload or reconnect must never resend the prompt.
 const replay: any[] = Array.isArray(message.replay) ? message.replay : [];
 if (replay.length) {
   if (raf.current !== null) { cancelAnimationFrame(raf.current); raf.current = null; }
   pendingEvents.current = [];
   buffer = [...replay];
   setTranscript(prev => {
     const base = latestHistory
       ? fromEntries(latestHistory.entries, latestHistory.leafId, true)
       : emptyTranscript;
     return withLive(keepLive(base, prev), replay);
   });
 } else if (message.state?.isStreaming) {
   setTranscript(prev => ({ ...prev, busy: true }));
 }
 // An existing chat may only receive its saved session binding DURING
 // attach. Re-read the file now, independently of the slower Pi RPC.
 void readFile(message.state.isStreaming).catch(() => {});
 void load(message.state.isStreaming).catch(err => { if (!disposed) setError(err.code?? String(err)); });
 } else if (message.type === 'pi_event') onEvent(message.event);
 else if (message.type === 'lagged') attach();
 else if (message.type === 'error') {
   setError(message.error);
   if (retryableAttachFailure(message.error, message.request_id)) retryAttach();
 }
 });
 attach();
 return () => {
 disposed = true;
 cancelRetry();
 ++loads;
 ++fileLoads;
 off();
 socket.send({ type: 'detach', chat_id: chatId });
 if (raf.current!== null) { cancelAnimationFrame(raf.current); raf.current = null; }
 pendingEvents.current = [];
 cancelExtensionUi();
 };
 }, [chatId]);

 // Self-heal if a terminal Pi event was lost while the tab was backgrounded,
 // the socket reconnected, or a history read failed. Never force a timeout on
 // actual model work: Pi's isStreaming is the source of truth.
 useEffect(() => {
   if (!transcript.busy) return;
   let cancelled = false;
   let checking = false;
   const check = async () => {
     if (cancelled || checking) return;
     checking = true;
     try {
       const state = await socket.command(chatId, { type: 'get_state' });
       if (cancelled || state?.isStreaming !== false) return;
       setTranscript(prev => applyEvent(prev, { type: 'agent_settled' }));
       await reload.current().catch(() => {});
     } catch {
       // The next poll or socket reconnect can recover the turn.
     } finally {
       checking = false;
     }
   };
   const interval = window.setInterval(() => { void check(); }, 20_000);
   const onVisible = () => {
     if (document.visibilityState === 'visible') void check();
   };
   document.addEventListener('visibilitychange', onVisible);
   return () => {
     cancelled = true;
     window.clearInterval(interval);
     document.removeEventListener('visibilitychange', onVisible);
   };
 }, [chatId, transcript.busy]);

 const run = (command: Record<string, unknown>) =>
 socket.command(chatId, command).catch(err => {
 setError(err.code?? String(err));
 throw err;
 });

 const queuedImages = useRef(new QueuedAttachments<unknown>());
 useEffect(() => { queuedImages.current.observe(transcript.queue); }, [transcript.queue]);
 useEffect(() => () => queuedImages.current.clear(), [chatId]);
 const queue = (type: 'steer' | 'follow_up', message: string, images: unknown[] = []) => {
 const kind = type === 'steer' ? 'steering' : 'followUp';
 const entry = queuedImages.current.remember(kind, message, images);
 return run({ type, message, ...(images.length && { images }) }).catch(error => {
   queuedImages.current.forget(kind, entry);
   throw error;
 });
 };

 const send = (message: string, images: unknown[] = [], later: 'steer' | 'followUp' = 'steer') => {
 const entry = transcript.busy ? queuedImages.current.remember(later === 'steer' ? 'steering' : 'followUp', message, images) : null;
 return run({ type: 'prompt', message, ...(images.length && { images }), ...(transcript.busy && { streamingBehavior: later }) }).catch(error => {
   if (entry) queuedImages.current.forget(later === 'steer' ? 'steering' : 'followUp', entry);
   throw error;
 });
 };

 const takeQueue = async () => {
 queuedImages.current.pause();
 try {
   const taken = await run({ type: 'clear_queue' });
   return queuedImages.current.take({ steering: taken?.steering ?? [], followUp: taken?.followUp ?? [] });
 } catch (error) {
   queuedImages.current.resume();
   throw error;
 }
 };
 const modelId = piState?.model? `${piState.model.provider}/${piState.model.id}` : '';
 // Detect a verified llama.cpp server via Pi's extension. A self-hosted URL
 // alone is not evidence: generic OpenAI-compatible APIs remain API controls.
 useEffect(() => {
  let disposed = false;
  setReasoningBackend(null);
  setReasoningBudget(null);
  setReasoningLevels([]);
  setReasoningSelectedLevel(null);
  if (!modelId) return;
  void socket.command(chatId, { type: 'provider', operation: 'reasoning' }).then(async (cap: any) => {
   if (disposed) return;
   if (cap?.kind === 'llama.cpp') {
    const saved = chatLocalBudget(chatId, modelId);
    // The Pi process can serve more than one chat. A new chat without a
    // saved budget must restore the server default, not another chat's cap.
    const next = saved;
    if (next !== cap.budget) {
     const updated = await socket.command(chatId, { type: 'provider', operation: 'reasoning', budget: next });
     if (disposed) return;
     setReasoningBudget(updated?.budget ?? null);
    } else setReasoningBudget(next);
    setReasoningBackend('llama.cpp');
   } else {
    setReasoningLevels(Array.isArray(cap?.levels) ? cap.levels : []);
    setReasoningSelectedLevel(typeof cap?.selectedLevel === 'string' ? cap.selectedLevel : null);
    setReasoningBackend(cap?.kind === 'none' ? 'none' : 'api');
   }
  }).catch(() => { if (!disposed) { setReasoningBackend('api'); setReasoningLevels([]); } });
  return () => { disposed = true; };
 }, [chatId, modelId]);
 const seenArmed = status['vesper-reasoning-control'] === 'armed';
 useEffect(() => {
 if (!seenArmed ||!modelId || armedModels.has(modelId)) return;
 armedModels.add(modelId);
 try { localStorage.setItem(ARMED, JSON.stringify([...armedModels])); } catch {}
 }, [seenArmed, modelId]);
 const armed = seenArmed || armedModels.has(modelId);

 return {
 id: chatId,
 transcript,
 historyReady,
 retryHistory: () => retryHistory.current(),
 piState,
 reasoningBackend,
 reasoningBudget,
 reasoningLevels,
 reasoningSelectedLevel,
 setLocalReasoningBudget: async (value: number | null) => {
  const updated = await run({ type: 'provider', operation: 'reasoning', budget: value });
  setReasoningBudget(updated.budget ?? null);
  return updated;
 },
 dialogs,
 status,
 extensionUi,
 dismissExtensionNotice: (id: string) =>
   setExtensionUi(ui => ({ ...ui, notices: ui.notices.filter(notice => notice.id !== id) })),
 error,
 // Hiding an inline error is a view-only action: it does not retry Pi and
 // does not dismiss the durable alert in the notification center.
 clearError: () => setError(null),
 run,
 send,
 edit: async (entryId: string) => {
 const result = await run({ type: 'tree', targetId: entryId });
 if (result?.cancelled) return;
 await reload.current();
 // Rewind may return an empty edited message. Never use a truthiness check.
 if (typeof result?.editorText === 'string') editorText.current?.(result.editorText);
 },
 fork: async (entryId: string) => {
 const result = await run({ type: 'fork', entryId });
 await reload.current();
 if (result?.text &&!result.cancelled) editorText.current?.(result.text);
 },
 regenerate: async (userEntryId: string, text: string, images: unknown[] = []) => {
 regenerating.current = true;
 try { await run({ type: 'tree', targetId: userEntryId }); } finally { regenerating.current = false; }
 await send(text, images);
 },
 /** The transcript again from Pi's session (after an edit made on its tree). */
 reload: () => reload.current(),
 abort: () => run({ type: 'abort' }),
 endThinking: reasoningBackend === 'llama.cpp' && armed? () => run({ type: 'reasoning-end' }) : undefined,
 bash: async (command: string, excludeFromContext: boolean) => {
 setTranscript(t => ({...t, messages: [...t.messages, { role: 'bashExecution', content: [], command, output: '', excludeFromContext, timestamp: Date.now() }] }));
 try { await run({ type: 'bash', command,...(excludeFromContext && { excludeFromContext }) }); }
 finally { await reload.current().catch(() => {}); }
 },
 abortBash: () => run({ type: 'abort_bash' }),
 unqueue: async (kind: 'steering' | 'followUp', index: number) => {
 const taken = await takeQueue();
 taken[kind].splice(index, 1);
 taken.images[kind].splice(index, 1);
 for (const [i, message] of taken.steering.entries()) await queue('steer', message, taken.images.steering[i]);
 for (const [i, message] of taken.followUp.entries()) await queue('follow_up', message, taken.images.followUp[i]);
 },
 takeQueue,
 answer: (id: string, reply: { value?: string; confirmed?: boolean; cancelled?: boolean; remember?: boolean }) =>
 run({ type: 'extension_ui_response', id,...reply }),
 refreshState: async () => setPiState(await run({ type: 'get_state' })),
 };
}
export type Chat = ReturnType<typeof useChat>;

// One attached chat: Pi state, transcript, open Pi dialogs and the status
// lines Pi extensions publish (setStatus), plus the commands the view needs.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { socket } from './socket';
import { applyEvent, emptyTranscript, fromEntries, keepLive, withLive, type Transcript } from './transcript';

const DIALOG_METHODS = ['select', 'confirm', 'input', 'editor'];

/** onEditorText: Pi (or an extension) puts text in the composer (`set_editor_text`). */
export function useChat(chatId: string, onEditorText?: (text: string) => void) {
  const [transcript, setTranscript] = useState<Transcript>(emptyTranscript);
  const [piState, setPiState] = useState<any>(null);
  const [dialogs, setDialogs] = useState<any[]>([]);
  const [status, setStatus] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const reload = useRef<() => Promise<void>>(async () => {});
  const editorText = useRef(onEditorText);
  editorText.current = onEditorText;
  // While regenerating, the text Pi hands back is sent at once, not typed in.
  const regenerating = useRef(false);

  useEffect(() => {
    const attach = () => socket.send({ type: 'attach', chat_id: chatId });
    const onEvent = (event: any) => {
      if (event.type === 'extension_ui_request') {
        if (event.method === 'set_editor_text') {
          if (!regenerating.current) editorText.current?.(event.text ?? '');
          return;
        }
        if (DIALOG_METHODS.includes(event.method)) setDialogs(open => [...open.filter(d => d.id !== event.id), event]);
        else if (event.method === 'setStatus') setStatus(s => ({ ...s, [event.statusKey]: event.statusText }));
        return;
      }
      if (event.type === 'vesper_dialog_closed') setDialogs(open => open.filter(d => d.id !== event.id));
      if (event.type === 'vesper_process_exit') setDialogs([]);
      if (buffer) buffer.push(event);
      else setTranscript(t => applyEvent(t, event));
      // The finished turn from Pi's file: final content and entry ids (a compaction too).
      if (event.type === 'agent_settled' || event.type === 'compaction_end') load(false);
    };
    // While the history loads, live events wait here and go on top of it.
    let buffer: any[] | null = null;
    let loads = 0;
    // The history straight from Pi's session file shows at once; Pi's own
    // answer (after it starts) replaces it and carries what is live.
    let fromPi = false;
    api<{ entries: any[]; leafId: string | null }>(`/ai-chat/chats/${chatId}/entries`)
      .then(({ entries, leafId }) => { if (!fromPi) setTranscript(prev => keepLive(fromEntries(entries, leafId), prev)); }, () => {});
    const load = async (busy: boolean) => {
      const mine = ++loads;
      buffer ??= [];
      try {
        const { entries, leafId } = await socket.command(chatId, { type: 'get_entries' });
        if (mine === loads) {
          fromPi = true;
          const live = buffer ?? [];
          setTranscript(prev => withLive(keepLive(fromEntries(entries, leafId, busy), prev), live));
        }
      } finally {
        if (mine === loads) buffer = null;
      }
    };
    reload.current = () => load(false);
    const off = socket.on(async message => {
      if (message.type === 'open') return attach();
      if (message.chat_id !== chatId) return;
      if (message.type === 'attached') {
        setError(null);
        setPiState(message.state);
        setDialogs(message.dialogs);
        await load(message.state.isStreaming).catch(err => setError(err.code ?? String(err)));
      } else if (message.type === 'pi_event') onEvent(message.event);
      else if (message.type === 'lagged') attach();
      else if (message.type === 'error') setError(message.error);
    });
    attach();
    return () => {
      off();
      socket.send({ type: 'detach', chat_id: chatId });
    };
  }, [chatId]);

  const run = (command: Record<string, unknown>) =>
    socket.command(chatId, command).catch(err => {
      setError(err.code ?? String(err));
      throw err;
    });

  // While Pi works a message waits: steer = at the next interruption point, followUp = after the turn.
  const send = (message: string, images: unknown[] = [], later: 'steer' | 'followUp' = 'steer') =>
    run({ type: 'prompt', message, ...(images.length && { images }), ...(transcript.busy && { streamingBehavior: later }) });

  // Pi only empties its queue whole; the ones kept go back in order.
  const takeQueue = async (): Promise<{ steering: string[]; followUp: string[] }> => {
    const taken = await run({ type: 'clear_queue' });
    return { steering: taken?.steering ?? [], followUp: taken?.followUp ?? [] };
  };

  return {
    transcript,
    piState,
    dialogs,
    status,
    error,
    run,
    send,
    // Pi's own tree: the conversation goes back to just before that message
    // of the person (a new branch in the same session); its text goes to the composer.
    edit: async (entryId: string) => {
      const result = await run({ type: 'tree', targetId: entryId });
      await reload.current();
      if (result?.editorText) editorText.current?.(result.editorText);
    },
    // Pi's fork: a new session from just before that message of the person; its text goes to the composer.
    fork: async (entryId: string) => {
      const result = await run({ type: 'fork', entryId });
      await reload.current();
      if (result?.text && !result.cancelled) editorText.current?.(result.text);
    },
    // ponytail: resends the text only; images of that message are not sent again.
    regenerate: async (userEntryId: string, text: string) => {
      regenerating.current = true;
      try {
        await run({ type: 'tree', targetId: userEntryId });
      } finally {
        regenerating.current = false;
      }
      await send(text);
    },
    abort: () => run({ type: 'abort' }),
    // The person's `!command` (`!!` = kept out of the model's context); its output streams, then Pi's file has it.
    bash: async (command: string, excludeFromContext: boolean) => {
      setTranscript(t => ({ ...t, messages: [...t.messages, { role: 'bashExecution', content: [], command, output: '', excludeFromContext, timestamp: Date.now() }] }));
      try {
        await run({ type: 'bash', command, ...(excludeFromContext && { excludeFromContext }) });
      } finally {
        await reload.current().catch(() => {});
      }
    },
    abortBash: () => run({ type: 'abort_bash' }),
    // ponytail: images of queued messages are lost when they are re-queued (Pi returns text only).
    unqueue: async (kind: 'steering' | 'followUp', index: number) => {
      const taken = await takeQueue();
      taken[kind].splice(index, 1);
      for (const message of taken.steering) await run({ type: 'steer', message });
      for (const message of taken.followUp) await run({ type: 'follow_up', message });
    },
    /** The queue's texts, removed from Pi (for the composer). */
    takeQueue,
    // remember (confirm only): the backend keeps the answer as a rule for this chat.
    answer: (id: string, reply: { value?: string; confirmed?: boolean; cancelled?: boolean; remember?: boolean }) =>
      run({ type: 'extension_ui_response', id, ...reply }),
    refreshState: async () => setPiState(await run({ type: 'get_state' })),
  };
}

export type Chat = ReturnType<typeof useChat>;

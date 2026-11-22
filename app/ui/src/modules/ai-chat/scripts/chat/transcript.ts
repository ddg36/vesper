// Chat transcript rebuilt from Pi's own records: `get_messages` for history,
// then live session events (Pi docs json.md). Pure functions, no UI.

import { editsOf, shown, swipesOf } from './edits.ts';

export type Block =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'toolCall'; id: string; name: string; arguments: unknown }
  | { type: 'image' | 'video' | 'audio'; mimeType?: string; data?: string; src?: string; url?: string; alt?: string };

export interface Message {
  role: string;
  content: string | Block[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  details?: any;
  stopReason?: string;
  errorMessage?: string;
  timestamp?: number;
  /** Assistant messages: who answered and what it cost (Pi's own fields). */
  provider?: string;
  model?: string;
  usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; totalTokens?: number; cost?: { total?: number } };
  /** Pi's session entry id; only on messages loaded from `get_entries`. */
  entryId?: string;
  /** `bashExecution` (the person's `!command`; `!!` = excludeFromContext). */
  command?: string;
  output?: string;
  exitCode?: number;
  cancelled?: boolean;
  excludeFromContext?: boolean;
  /** `compactionSummary` / `branchSummary`: what Pi summarized. */
  summary?: string;
  tokensBefore?: number;
  tokensAfter?: number;
}

export interface ToolRun {
  name: string;
  args: unknown;
  status: 'running' | 'done' | 'error';
  output: string;
  /** Images the tool returned (data: URLs), e.g. canvas `look` or `read` of a picture. */
  images?: string[];
  details?: any;
  startedAt?: number;
  endedAt?: number;
}

export interface Queue { steering: string[]; followUp: string[] }
export interface ActivityRecord {
  kind: 'response' | 'compaction';
  endedAt: number;
  ms: number;
  output?: number;
  firstTokenMs?: number;
  tpsApprox?: number;
  before?: number;
  after?: number;
  aborted?: boolean;
}

export interface Transcript {
  messages: Message[];
  tools: Record<string, ToolRun>;
  busy: boolean;
  /** Pi is summarizing the old context (its `compaction_start` .. `compaction_end`): why, while it lasts. */
  compacting?: string;
  /** Real compaction timing, retained across async history refreshes. */
  compactionStartedAt?: number;
  compactionBefore?: number;
  lastCompaction?: { endedAt: number; ms: number; before?: number; after?: number; aborted: boolean };
  /** Arrival of the first actual text/thinking delta in the current turn. */
  firstTokenAt?: number;
  /** Messages Pi holds for later (`queue_update`): steer = next interruption point, follow-up = after the turn. */
  queue?: Queue;
  /** When the running turn started (ms), and the last finished turn's time and output tokens. */
  startedAt?: number;
  lastTurn?: { ms: number; output: number; firstTokenMs?: number; tpsApprox?: number };
  lastTurnEndedAt?: number;
  /** Last five completed activities, a compact, in-session diagnostic history. */
  activityHistory?: ActivityRecord[];
}

export const emptyTranscript: Transcript = { messages: [], tools: {}, busy: false };
const idleCompaction = { compacting: undefined, compactionStartedAt: undefined, compactionBefore: undefined };

/** Fill in post-compaction context only from an actual Pi session-stats measurement. */
export function measuredCompactionAfter(state: Transcript, after: number): Transcript {
  const compact = state.lastCompaction;
  if (!compact || compact.aborted || compact.after != null ||
      !Number.isFinite(after) || after < 0 ||
      (compact.before != null && after > compact.before)) return state;
  return {
    ...state,
    lastCompaction: { ...compact, after },
    activityHistory: state.activityHistory?.map(item =>
      item.kind === 'compaction' && item.endedAt === compact.endedAt ? { ...item, after } : item),
  };
}


/** What survives a reload of the history (`fromEntries` knows only messages). */
export const keepLive = (next: Transcript, prev: Transcript): Transcript =>
  ({ ...next, queue: prev.queue, startedAt: prev.startedAt, firstTokenAt: prev.firstTokenAt,
     compacting: prev.compacting, compactionStartedAt: prev.compactionStartedAt,
     compactionBefore: prev.compactionBefore, lastCompaction: prev.lastCompaction, lastTurn: prev.lastTurn, lastTurnEndedAt: prev.lastTurnEndedAt,
     activityHistory: prev.activityHistory });

/** Tokens the active branch spent (input + output of every answer) and the context of the last one.
 * Fixed: respects compaction/branch boundaries so total doesn't grow beyond window after compact,
 * and context is always the real last totalTokens (not doubled).
 */
export function tokenUse(messages: Message[]): { total: number; context: number } {
 // Find last compaction/branch boundary - everything before it was summarized
 let lastCompactionIdx = -1;
 for (let i = messages.length - 1; i >= 0; i--) {
 const r = (messages[i] as any).role;
 if (r === 'compactionSummary' || r === 'branchSummary') { lastCompactionIdx = i; break; }
 }
 const relevant = lastCompactionIdx >= 0? messages.slice(lastCompactionIdx + 1) : messages;
 let total = 0;
 let context = 0;
 let lastTotalTokens = 0;
 for (const m of relevant) {
 if (m.role!== 'assistant' ||!m.usage) continue;
 const input = (m.usage.input?? 0) + (m.usage.cacheRead?? 0) + (m.usage.cacheWrite?? 0);
 total += input + (m.usage.output?? 0);
 if (typeof m.usage.totalTokens === 'number') {
 lastTotalTokens = m.usage.totalTokens;
 context = lastTotalTokens;
 }
 }
 if (context === 0) {
 // Never carry pre-compaction usage over a compaction/branch boundary.
 for (let i = messages.length - 1; i > lastCompactionIdx; i--) {
 const u = (messages[i] as any).usage;
 if (u?.totalTokens) { context = u.totalTokens; break; }
 }
 if (total === 0 && context) total = context;
 }
 return { total: total || context, context };
}

/** The active branch of a session (`get_entries`: leaf back to the root
 *  through parentId), as messages carrying their entry id. */
export function fromEntries(entries: any[], leafId: string | null, busy = false): Transcript {
  const byId = new Map(entries.map(e => [e.id, e]));
  const branch: Message[] = [];
  const path: any[] = [];
  for (let e = leafId ? byId.get(leafId) : undefined; e; e = byId.get(e.parentId)) path.push(e);
  // The message tools' edits (pi-extension/messages.ts): edited, hidden, deleted, merged.
  const edits = editsOf([...path].reverse());
  const push = (m: any) => { const s = shown(m, edits); if (s) branch.push(s); };
  for (const e of path) {
    if (e.type === 'message' && e.message) push({ ...e.message, entryId: e.id });
    // Marks in the conversation: it went on through a compaction, or came back from another branch.
    // What an extension told the model and chose to show (Canvas mode's note).
    else if (e.type === 'custom_message' && e.display) {
      push({ role: 'custom', customType: e.customType, content: e.content ?? [], details: e.details, timestamp: Date.parse(e.timestamp) || undefined, entryId: e.id } as any);
    }
    // Where the prompt's prefix changed (pi-extension/prefix-watch.ts): not shown, the chat's clock reads it.
    else if (e.type === 'custom' && e.customType === 'vesper-prefix' && e.data?.changed?.length) {
      branch.push({ role: 'prefix', changed: e.data.changed, content: [], timestamp: Date.parse(e.timestamp) || undefined, entryId: e.id } as any);
    }
    else if (e.type === 'compaction' || e.type === 'branch_summary') {
      branch.push({ role: e.type === 'compaction' ? 'compactionSummary' : 'branchSummary', content: [], summary: e.summary,
        tokensBefore: e.tokensBefore, tokensAfter: e.tokensAfter,
        timestamp: Date.parse(e.timestamp) || undefined, entryId: e.id });
    }
  }
  const messages = branch.reverse();
  // The last reply's swipes: the other replies to the same message (regenerated ones stay as branches).
  const last = [...messages].reverse().find(m => m.role === 'assistant' && m.entryId);
  if (last) (last as any).swipes = swipesOf(entries, last.entryId!);
  return { messages, tools: {}, busy };
}

const key = (m: any) => `${m?.role}:${m?.timestamp}`;

/** Live events that arrived while the history loaded, applied on top of it;
 *  messages the history already has are not added twice. */
export function withLive(history: Transcript, events: any[]): Transcript {
  const known = new Set(history.messages.filter(m => m.timestamp).map(key));
  return events.reduce((state, event) => {
    if ((event?.type === 'message_start' || event?.type === 'message_end') && known.has(key(event.message))) return state;
    // Pi replay restores the phase. It carries no event times, and an existing
    // activity entry already has the observed duration and measured context.
    if (event?.type === 'compaction_start') return {
      ...state, compacting: event.reason ?? 'manual',
      compactionStartedAt: history.compactionStartedAt, compactionBefore: history.compactionBefore,
    };
    if (event?.type === 'compaction_end') return { ...state, ...idleCompaction };
    if (event?.type === 'agent_settled' || (event?.type === 'agent_end' && event.willRetry !== true)) {
      return { ...state, ...idleCompaction, busy: false, startedAt: undefined, firstTokenAt: undefined };
    }
    return applyEvent(state, event);
  }, history);
}

export function blocks(message: Message): Block[] {
  return typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content ?? [];
}

/** A message's images as Pi takes them in a prompt. */
export function imagesOf(message: Message) {
  return blocks(message).flatMap(b => (b.type === 'image' && b.data ? [{ type: 'image' as const, data: b.data, mimeType: b.mimeType ?? 'image/png' }] : []));
}

/** The person's `!command`s one after another share one terminal card
 *  (Aurora's): a run of them becomes one entry whose `runs` are the commands
 *  in order (the last one's id, so a live one is still seen as live). */
export function groupShell(list: Message[]): Message[] {
  const out: Message[] = [];
  for (const m of list) {
    const prev: any = out[out.length - 1];
    if (m.role === 'bashExecution' && prev?.role === 'bashExecution') out[out.length - 1] = { ...m, runs: [...(prev.runs ?? [prev]), m] } as any;
    else out.push(m);
  }
  return out;
}

/** One answer per turn, as Aurora drew it: the assistant messages of a turn
 *  — Pi sends one per model call: some text and a tool, then more text —
 *  become one, their blocks in order and their output tokens added up. */
export function mergeTurns(list: Message[]): Message[] {
  const out: Message[] = [];
  for (const m of list) {
    const prev: any = out[out.length - 1];
    // A notice of the turn (a retry) goes inside its answer.
    if ((m as any).role === 'notice' && prev?.role === 'assistant') { out[out.length - 1] = { ...prev, content: [...blocks(prev), { type: 'notice', ...(m as any).notice }] }; continue; }
    if (m.role !== 'assistant' || prev?.role !== 'assistant') { out.push(m); continue; }
    const next: any = m;
    out[out.length - 1] = {
      ...next,
      model: prev.model ?? next.model,
      timestamp: prev.timestamp ?? next.timestamp,
      content: [...blocks(prev), ...blocks(m)],
      usage: prev.usage || next.usage ? { ...next.usage, output: (prev.usage?.output ?? 0) + (next.usage?.output ?? 0) } : undefined,
      errorMessage: [prev.errorMessage, next.errorMessage].filter(Boolean).join(' · ') || undefined,
    };
  }
  return out;
}

/** Text of a tool result (`{content:[{type:"text",text}]}`). */
export function resultText(result: any): string {
  if (result == null) return '';
  if (typeof result === 'string') return result;
  return (result.content ?? []).filter((c: any) => c?.type === 'text').map((c: any) => c.text ?? '').join('\n');
}

/** Images of a tool result, as data: URLs. */
export function resultImages(result: any): string[] {
  return (result?.content ?? []).filter((c: any) => c?.type === 'image' && c.data).map((c: any) => `data:${c.mimeType ?? 'image/png'};base64,${c.data}`);
}

function endText(content: any, field: 'text' | 'thinking'): string {
  return typeof content === 'string' ? content : content?.[field] ?? '';
}

function updateLast(messages: Message[], update: (content: Block[]) => void): Message[] {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant' || last.entryId) return messages;
  const content = [...blocks(last)];
  update(content);
  return [...messages.slice(0, -1), { ...last, content }];
}

/** A notice of the turn (Pi retrying on its own), put in or updated by its id. */
function upsertNotice(state: Transcript, notice: { id: string; kind: string; attempt: number; max?: number | null; reason?: string }): Transcript {
  const at = state.messages.findIndex((m: any) => m.role === 'notice' && m.notice?.id === notice.id);
  const item = { role: 'notice', content: [], notice: { ...(at >= 0 ? (state.messages[at] as any).notice : {}), ...notice } } as any;
  const messages = at >= 0 ? state.messages.map((m, i) => (i === at ? item : m)) : [...state.messages, item];
  return { ...state, messages };
}

const appendActivity = (state: Transcript, event: ActivityRecord) =>
  [...(state.activityHistory ?? []).filter(item => item.endedAt !== event.endedAt), event].slice(-5);

export function applyEvent(state: Transcript, event: any, now = Date.now()): Transcript {
  switch (event?.type) {
    case 'compaction_start':
      return { ...state, compacting: event.reason ?? 'manual',
        compactionStartedAt: state.compactionStartedAt ?? now,
        compactionBefore: state.compactionStartedAt ? state.compactionBefore : tokenUse(state.messages).context || undefined };
    case 'compaction_end': {
      const startedAt = state.compactionStartedAt;
      if (startedAt == null) return { ...state, ...idleCompaction };
      const before = state.compactionBefore;
      const after = event.result?.tokensAfter;
      const lastCompaction = { endedAt: now, ms: Math.max(0, now - startedAt),
        before, ...(typeof after === 'number' && Number.isFinite(after) && after >= 0 ? { after } : {}),
        aborted: event.aborted === true };
      return { ...state, ...idleCompaction, lastCompaction,
        activityHistory: appendActivity(state, { kind: 'compaction', ...lastCompaction }) };
    }
    case 'agent_start':
      return { ...state, busy: true, startedAt: state.busy && state.startedAt ? state.startedAt : now,
        firstTokenAt: state.busy ? state.firstTokenAt : undefined };
    // Pi RPC sends `agent_end` (not necessarily `agent_settled`). A retry
    // temporarily ends a model call but must NOT end the visible agent turn.
    case 'agent_end':
      if (event.willRetry === true) return state;
      // fall through
    case 'agent_settled': {
      const { startedAt } = state;
      if (!startedAt) return { ...state, busy: false, startedAt: undefined, firstTokenAt: undefined,
        compacting: undefined, compactionStartedAt: undefined, compactionBefore: undefined };
      const output = state.messages.filter(m => m.role === 'assistant' && (m.timestamp ?? 0) >= startedAt).reduce((n, m) => n + (m.usage?.output ?? 0), 0);
      const firstTokenMs = state.firstTokenAt ? Math.max(0, state.firstTokenAt - startedAt) : undefined;
      const toolMs = Object.values(state.tools).reduce((ms, run) =>
        run.startedAt && run.endedAt && run.startedAt >= startedAt
          ? ms + Math.max(0, run.endedAt - run.startedAt) : ms, 0);
      const generationMs = state.firstTokenAt ? now - state.firstTokenAt - toolMs : 0;
      // Approximate average only: Pi sends verified output tokens at turn end,
      // but does not supply a live token rate. Excludes completed tool durations.
      const tpsApprox = output > 0 && generationMs >= 1000
        ? Math.round(output * 10_000 / generationMs) / 10 : undefined;
      return { ...state, busy: false, startedAt: undefined, firstTokenAt: undefined,
        compacting: undefined, compactionStartedAt: undefined, compactionBefore: undefined,
        lastTurnEndedAt: now, lastTurn: { ms: now - startedAt, output,
          ...(firstTokenMs != null ? { firstTokenMs } : {}),
          ...(tpsApprox != null ? { tpsApprox } : {}) },
        activityHistory: appendActivity(state, {
          kind: 'response', endedAt: now, ms: now - startedAt, output,
          ...(firstTokenMs != null ? { firstTokenMs } : {}),
          ...(tpsApprox != null ? { tpsApprox } : {})
        }) };
    }
    case 'vesper_process_exit':
      return { ...state, busy: false, startedAt: undefined, firstTokenAt: undefined,
        queue: undefined, compacting: undefined, compactionStartedAt: undefined, compactionBefore: undefined };
    case 'entry_appended': {
      const e = event.entry;
      if (e?.type !== 'custom' || e.customType !== 'vesper-prefix' || !e.data?.changed?.length) return state;
      return { ...state, messages: [...state.messages, { role: 'prefix', changed: e.data.changed, content: [], timestamp: Date.parse(e.timestamp) || now } as any] };
    }
    // The person's `!command` while it runs: its output grows on the pending message.
    case 'bash_execution_update': {
      let i = state.messages.length - 1;
      while (i >= 0 && !(state.messages[i].role === 'bashExecution' && !state.messages[i].entryId)) i--;
      if (i < 0) return state;
      const messages = [...state.messages];
      messages[i] = { ...messages[i], output: (messages[i].output ?? '') + (event.delta ?? '') };
      return { ...state, messages };
    }
    // Pi retries on its own after a provider error: one notice per retry,
    // turned into how it ended.
    case 'auto_retry_start':
      return upsertNotice(state, { id: `retry:${event.attempt ?? 0}`, kind: 'retry', attempt: event.attempt ?? 0, max: event.maxAttempts ?? null, reason: String(event.errorMessage ?? '').trim() });
    case 'auto_retry_end':
      return upsertNotice(state, { id: `retry:${event.attempt ?? 0}`, kind: event.success === false ? 'retry_failed' : 'retry_ok', attempt: event.attempt ?? 0, reason: String(event.finalError ?? '').trim() });
    case 'queue_update':
      return { ...state, queue: { steering: event.steering ?? [], followUp: event.followUp ?? [] } };
    case 'message_start':
      return { ...state, messages: [...state.messages, { ...event.message, content: event.message.content ?? [] }] };
    case 'message_end': {
      const last = state.messages[state.messages.length - 1];
      const messages = last?.role === event.message.role && !last.entryId ? state.messages.slice(0, -1) : state.messages;
      return { ...state, messages: [...messages, event.message] };
    }
    case 'message_update': {
      const ev = event.assistantMessageEvent ?? {};
      const i = ev.contentIndex ?? 0;
      const messages = updateLast(state.messages, content => {
        const block: any = content[i];
        switch (ev.type) {
          case 'text_start': content[i] = { type: 'text', text: '' }; break;
          case 'text_delta': content[i] = { type: 'text', text: (block?.text ?? '') + ev.delta }; break;
          case 'text_end': content[i] = { type: 'text', text: endText(ev.content, 'text') }; break;
          case 'thinking_start': content[i] = { type: 'thinking', thinking: '' }; break;
          case 'thinking_delta': content[i] = { type: 'thinking', thinking: (block?.thinking ?? '') + ev.delta }; break;
          case 'thinking_end': content[i] = { type: 'thinking', thinking: endText(ev.content, 'thinking') }; break;
          case 'toolcall_start': content[i] = { type: 'toolCall', id: ev.id, name: ev.toolName, arguments: {} }; break;
          case 'toolcall_end': content[i] = { type: 'toolCall', ...ev.toolCall }; break;
        }
      });
      const isFirstOutput = !state.firstTokenAt && state.busy &&
        ['text_delta', 'thinking_delta'].includes(ev.type) && Boolean(ev.delta);
      return { ...state, messages, ...(isFirstOutput ? { firstTokenAt: now } : {}) };
    }
    case 'tool_execution_start':
      return { ...state, tools: { ...state.tools, [event.toolCallId]: { name: event.toolName, args: event.args, status: 'running', output: '', startedAt: now } } };
    case 'tool_execution_update':
    case 'tool_execution_end': {
      const run = state.tools[event.toolCallId] ?? { name: event.toolName, args: event.args, status: 'running', output: '' };
      const done = event.type === 'tool_execution_end';
      const status = done ? (event.isError ? 'error' : 'done') : 'running';
      const output = resultText(done ? event.result : event.partialResult);
      const next: ToolRun = { ...run, status, output, ...(done && { endedAt: now }) };
      if (done && event.result?.details !== undefined) next.details = event.result.details;
      if (done) next.images = resultImages(event.result);
      return { ...state, tools: { ...state.tools, [event.toolCallId]: next } };
    }
    default:
      return state;
  }
}

/** A model server on this machine or its network is local; anything else is a cloud. */
export function isLocalUrl(url?: string): boolean {
  try {
    const host = new URL(url ?? '').hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || host.endsWith('.local') || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  } catch {
    return false;
  }
}

// Chat transcript rebuilt from Pi's own records: `get_messages` for history,
// then live session events (Pi docs json.md). Pure functions, no UI.

export type Block =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'toolCall'; id: string; name: string; arguments: unknown }
  | { type: 'image'; mimeType?: string; data?: string };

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
  usage?: { input?: number; output?: number; totalTokens?: number; cost?: { total?: number } };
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
}

export interface ToolRun {
  name: string;
  args: unknown;
  status: 'running' | 'done' | 'error';
  output: string;
  details?: any;
  startedAt?: number;
  endedAt?: number;
}

export interface Queue { steering: string[]; followUp: string[] }

export interface Transcript {
  messages: Message[];
  tools: Record<string, ToolRun>;
  busy: boolean;
  /** Messages Pi holds for later (`queue_update`): steer = next interruption point, follow-up = after the turn. */
  queue?: Queue;
  /** When the running turn started (ms), and the last finished turn's time and output tokens. */
  startedAt?: number;
  lastTurn?: { ms: number; output: number };
}

export const emptyTranscript: Transcript = { messages: [], tools: {}, busy: false };

/** What survives a reload of the history (`fromEntries` knows only messages). */
export const keepLive = (next: Transcript, prev: Transcript): Transcript =>
  ({ ...next, queue: prev.queue, startedAt: prev.startedAt, lastTurn: prev.lastTurn });

/** Tokens the active branch spent (input + output of every answer) and the context of the last one. */
export function tokenUse(messages: Message[]): { total: number; context: number } {
  let total = 0, context = 0;
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.usage) continue;
    total += (m.usage.input ?? 0) + (m.usage.output ?? 0);
    context = m.usage.totalTokens ?? context;
  }
  return { total, context };
}

/** The active branch of a session (`get_entries`: leaf back to the root
 *  through parentId), as messages carrying their entry id. */
export function fromEntries(entries: any[], leafId: string | null, busy = false): Transcript {
  const byId = new Map(entries.map(e => [e.id, e]));
  const branch: Message[] = [];
  for (let e = leafId ? byId.get(leafId) : undefined; e; e = byId.get(e.parentId)) {
    if (e.type === 'message' && e.message) branch.push({ ...e.message, entryId: e.id });
    // Marks in the conversation: it went on through a compaction, or came back from another branch.
    else if (e.type === 'compaction' || e.type === 'branch_summary') {
      branch.push({ role: e.type === 'compaction' ? 'compactionSummary' : 'branchSummary', content: [], summary: e.summary,
        tokensBefore: e.tokensBefore, timestamp: Date.parse(e.timestamp) || undefined, entryId: e.id });
    }
  }
  return { messages: branch.reverse(), tools: {}, busy };
}

const key = (m: any) => `${m?.role}:${m?.timestamp}`;

/** Live events that arrived while the history loaded, applied on top of it;
 *  messages the history already has are not added twice. */
export function withLive(history: Transcript, events: any[]): Transcript {
  const known = new Set(history.messages.filter(m => m.timestamp).map(key));
  return events.reduce((state, event) =>
    (event?.type === 'message_start' || event?.type === 'message_end') && known.has(key(event.message)) ? state : applyEvent(state, event), history);
}

export function blocks(message: Message): Block[] {
  return typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content ?? [];
}

/** Text of a tool result (`{content:[{type:"text",text}]}`). */
export function resultText(result: any): string {
  if (result == null) return '';
  if (typeof result === 'string') return result;
  return (result.content ?? []).filter((c: any) => c?.type === 'text').map((c: any) => c.text ?? '').join('\n');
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

export function applyEvent(state: Transcript, event: any, now = Date.now()): Transcript {
  switch (event?.type) {
    case 'agent_start':
      return { ...state, busy: true, startedAt: state.busy && state.startedAt ? state.startedAt : now };
    case 'agent_settled': {
      const { startedAt } = state;
      if (!startedAt) return { ...state, busy: false };
      const output = state.messages.filter(m => m.role === 'assistant' && (m.timestamp ?? 0) >= startedAt).reduce((n, m) => n + (m.usage?.output ?? 0), 0);
      return { ...state, busy: false, startedAt: undefined, lastTurn: { ms: now - startedAt, output } };
    }
    case 'vesper_process_exit':
      return { ...state, busy: false, startedAt: undefined, queue: undefined };
    // The person's `!command` while it runs: its output grows on the pending message.
    case 'bash_execution_update': {
      let i = state.messages.length - 1;
      while (i >= 0 && !(state.messages[i].role === 'bashExecution' && !state.messages[i].entryId)) i--;
      if (i < 0) return state;
      const messages = [...state.messages];
      messages[i] = { ...messages[i], output: (messages[i].output ?? '') + (event.delta ?? '') };
      return { ...state, messages };
    }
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
      return { ...state, messages };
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

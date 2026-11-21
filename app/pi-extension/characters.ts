// Character chats (crate …/features/ai_chat/characters/prompt.rs). Before
// each turn of a chat bound to a character or a group, vesper builds the
// prompt: it replaces Pi's system prompt (`{{original}}` in it is Pi's own),
// and what goes inside the conversation at a depth (the Author's Note, deep
// lore…) is put in on every model request of the turn. A card without tools
// turns Pi's tools off for its chat (each chat has its own Pi).
//
// The app tells who speaks next (`character-turn`): in a group the reply
// carries a marker "[Name speaks next]" the transcript shows as the speaker;
// with `trigger` the character speaks without a message of the person (a
// group's next speaker, auto mode). A chat opens with its greeting
// (`character-greet`), which the model reads as the character's message.
// A chat without a character, a slow or missing vesper: nothing changes.
// Outside vesper (no VESPER_URL / VESPER_TOKEN) nothing is installed.
// Macros ({{char}}, {{user}}, {{random::a::b}}, {{time}}…) are filled by vesper
// in what it writes (the card, notes, lore); here, in what reaches the model
// without passing there: the person's messages, inserted lines, greetings, a
// reply that copied one (character chats), and Pi's own prompt (every chat).

const WAIT_MS = 2500;
const RECENT = 12;
export const SPEAKER = 'vesper-speaker';
export const GREETING = 'vesper-greeting';
/** A line on a separate-minds group's stage (the person's, or a member's reply from its own Pi). */
export const SAID = 'vesper-said';
const NOTE = 'vesper-note';

export type Injection = { depth: number; role: string; text: string; source?: string };

let next: { id: string; name: string } | null = null;
let markerSent = false;
let injections: Injection[] = [];
let savedTools: string[] | null = null;
/** Who is speaking this turn (a group's member, or the chat's character): its pictures are its own. */
let speakingId: string | null = null;
/** Pi's tool for a character's pictures (send_picture): on even when the card plays with no tools. */
export const PICTURE_TOOL = 'send_picture';
export const IMAGE = 'vesper-image';
let sampling: Record<string, number> | null = null;
/** The prompt of a reply started by `character-turn` (that run skips before_agent_start), forced on its requests. */
let forced: string | null = null;
/** Pi's own prompt as the last before_agent_start saw it ({{original}} in a forced prompt). */
let original = '';
let refresh: ((entries: any[], prompt: string, speaker: string | null) => Promise<any>) | null = null;
/** The names the macros take in this chat (vesper's pack), and whether it plays a character. */
let names: Names | null = null;
let playing = false;
/** Turns run in this session, the one a picture was last sent in, and what the person last said. */
let turnNo = 0;
let lastPictureTurn = -99;
let lastAsk = '';

export interface Names { char: string; user: string; group?: string; solo?: boolean }

const ASKS_PICTURE = /\b(photo|picture|pic|selfie|draw|show me|foto|imagen|dibuj\w*|mu[eé]strame|ens[eé][nñ]ame|m[aá]ndame)\b/i;

/** A tool call in a line for the character's activity: the command, the file, else its arguments. */
export function didWhat(tool: string, args: any): string {
  const a = args && typeof args === 'object' ? args : {};
  const what = a.command ?? a.path ?? a.file_path ?? a.filePath ?? a.url ?? a.query ?? a.description ?? a.pattern;
  return String(what ?? JSON.stringify(a)).replace(/\s+/g, ' ').trim().slice(0, 400);
}

/** The tools a character keeps of Pi's `all`: none but send_picture off, all on, or its own list on. */
export function toolsKept(all: string[], on: boolean, only: string[] = []): string[] {
  if (!on) return all.filter(n => n === PICTURE_TOOL);
  return only.length ? all.filter(n => n === PICTURE_TOOL || only.includes(n)) : all;
}

/** One picture per scene: another only a turn later, unless the person just asked for one. */
export function pictureAllowed(turn: number, lastSent: number, ask: string): boolean {
  return ASKS_PICTURE.test(ask) || turn - lastSent >= 2;
}

const MACRO = /\{\{\/\/[\s\S]*?\}\}|\{\{\s*random\s*::?\s*([\s\S]*?)\}\}|\{\{\s*(char|user|group|charifnotgroup|time|date|weekday|isotime|isodate|newline|trim|noop)\s*\}\}|<(bot|user|char)>/gi;
const two = (n: number) => String(n).padStart(2, '0');

/** SillyTavern's macros filled in, as vesper does (crate characters/prompt.rs `expand`); unknown ones stay. */
export function expandMacros(text: string, n: Names, now = new Date(), pick = (len: number) => Math.floor(Math.random() * len)): string {
  return text.replace(MACRO, (_whole, options: string | undefined, name: string | undefined, tag: string | undefined) => {
    if (options !== undefined) {
      const list = options.includes('::') ? options.split('::') : options.split(',');
      return list[Math.min(pick(list.length), list.length - 1)].trim();
    }
    switch ((name ?? tag ?? '').toLowerCase()) {
      case 'char': case 'bot': return n.char;
      case 'user': return n.user;
      case 'group': return n.group || n.char;
      case 'charifnotgroup': return n.solo === false ? n.group || n.char : n.char;
      case 'time': return now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      case 'date': return now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
      case 'weekday': return now.toLocaleDateString('en-US', { weekday: 'long' });
      case 'isotime': return `${two(now.getHours())}:${two(now.getMinutes())}`;
      case 'isodate': return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
      case 'newline': return '\n';
      default: return '';
    }
  });
}

const hasMacro = (text: string) => { MACRO.lastIndex = 0; const found = MACRO.test(text); MACRO.lastIndex = 0; return found; };

/** A character chat's messages with their macros filled: the person's, replies (not tool calls), and lines
 *  vesper's extensions put in (greetings, inserted system messages, stage lines); tool results stay as they are. */
export function withMacros<T>(messages: T[], n: Names): T[] {
  let changed = false;
  const fill = (content: any) => {
    if (typeof content === 'string') return hasMacro(content) ? ((changed = true), expandMacros(content, n)) : content;
    if (!Array.isArray(content)) return content;
    return content.map((b: any) => (b?.type === 'text' && typeof b.text === 'string' && hasMacro(b.text) ? ((changed = true), { ...b, text: expandMacros(b.text, n) }) : b));
  };
  const out = messages.map((m: any) => {
    const reads = m?.role === 'user' || m?.role === 'custom' || (m?.role === 'assistant' && !(Array.isArray(m.content) && m.content.some((b: any) => b?.type === 'toolCall')));
    return reads ? { ...m, content: fill(m.content) } : m;
  });
  return changed ? (out as T[]) : messages;
}

/** The depth notes of the chat's last prompt (the inspector names what each one is). */
export const injectionsNow = (): Injection[] => injections;

export function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.flatMap((b: any) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n');
}

/** The branch's latest message texts (greetings count), oldest first, the prompt last. */
export function recentTexts(entries: any[], prompt: string, max = RECENT): string[] {
  const texts = entries.flatMap(e => {
    if (e?.type === 'message' && (e.message?.role === 'user' || e.message?.role === 'assistant')) return [textOf(e.message.content)];
    if (e?.type === 'custom_message' && e.customType === GREETING) return [textOf(e.content)];
    return [];
  }).filter(t => t.trim());
  if (prompt.trim() && texts[texts.length - 1] !== prompt) texts.push(prompt);
  return texts.slice(-max);
}

/** The person's messages in the branch, this prompt included (the Author's Note's frequency). */
export function userTurns(entries: any[], prompt: string): number {
  const users = entries.filter(e => e?.type === 'message' && e.message?.role === 'user');
  const last = users.length ? textOf(users[users.length - 1].message.content) : null;
  return users.length + (prompt.trim() && last !== prompt ? 1 : 0);
}

/** The injections at their depth (0 = after the last message; 4 = before the
 *  4 latest), in the order given, as context messages the model reads. A
 *  reply's tool calls going on are no messages of the chat: the depth counts
 *  before them (a note after a tool's result reads as the person speaking). */
export function withInjections<T>(messages: T[], list: Injection[], now = Date.now()): T[] {
  if (!list.length) return messages;
  const lastUser = messages.findLastIndex((m: any) => m?.role === 'user');
  const calling = messages.findIndex((m: any, i) => i > lastUser && m?.role === 'assistant' && Array.isArray(m.content) && m.content.some((b: any) => b?.type === 'toolCall'));
  const n = calling < 0 ? messages.length : calling;
  const out: any[] = [];
  for (let i = 0; i <= n; i++) {
    for (const inj of list) if (Math.max(0, n - Math.max(0, inj.depth)) === i) out.push({ role: 'custom', customType: NOTE, content: inj.text, display: false, timestamp: now });
    if (i < n) out.push(messages[i]);
  }
  return out.concat(messages.slice(n));
}

/** Greetings come in with the first message (after it, as Pi files them): put them before it. */
export function greetingsFirst<T>(messages: T[]): T[] {
  const first = messages.findIndex((m: any) => m?.role === 'user');
  if (first < 0) return messages;
  let end = first + 1;
  while (end < messages.length && (messages[end] as any)?.role === 'custom' && (messages[end] as any).customType === GREETING) end++;
  if (end === first + 1) return messages;
  return [...messages.slice(0, first), ...messages.slice(first + 1, end), messages[first], ...messages.slice(end)];
}

/** The character's sampling on a request to a local OpenAI-compatible server (llama.cpp reads
 *  top_k, min_p and repeat_penalty too); other APIs keep their own. */
// ponytail: OpenAI-compatible only; map the names per API if cloud models get characters.
export function withSampling(payload: unknown, api: string | undefined, own: Record<string, number> | null): unknown {
  if (!own || api !== 'openai-completions' || !payload || typeof payload !== 'object') return undefined;
  const keep = Object.fromEntries(Object.entries(own).filter(([, v]) => typeof v === 'number'));
  return Object.keys(keep).length ? { ...(payload as object), ...keep } : undefined;
}

/** A greeting the chat opened with, read by the model as the character's own message. */
export function greetingsAsReplies<T>(messages: T[], model: any): T[] {
  if (!model?.api) return messages;
  let changed = false;
  const out = messages.map((m: any) => {
    if (m?.role !== 'custom' || m.customType !== GREETING) return m;
    changed = true;
    return {
      role: 'assistant', content: [{ type: 'text', text: textOf(m.content) }], api: model.api, provider: model.provider, model: model.id,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'stop', timestamp: m.timestamp ?? Date.now(),
    };
  });
  return changed ? (out as T[]) : messages;
}

/** The request's system messages as one head holding `text` and the current tools, as
 *  Pi projects a before_agent_start prompt (agent-session's forced prompt projection). */
export function forcedHead(messages: any[], text: string): any[] {
  const current = [...messages].reverse().find(m => m?.role === 'system');
  const head = { role: 'system', content: text, ...(current?.toolsAdded ? { toolsAdded: current.toolsAdded } : {}), timestamp: current?.timestamp ?? Date.now() };
  return [head, ...messages.filter(m => m?.role !== 'system')];
}

/** Control action `character-turn`: who speaks next; `trigger` starts that turn now. Such a
 *  turn skips before_agent_start, so its speaker's prompt is fetched here and forced on it. */
export async function characterTurn(pi: any, request: { speaker?: string; name?: string; trigger?: boolean }, ctx?: any) {
  next = request.speaker ? { id: String(request.speaker), name: String(request.name ?? '') } : null;
  const trigger = Boolean(request.trigger && next);
  markerSent = trigger;
  if (trigger) {
    const speaker = next!;
    next = null;
    const pack = refresh ? await refresh(ctx?.sessionManager?.getBranch?.() ?? [], '', speaker.id) : null;
    forced = pack ? String(pack.system ?? '').split('{{original}}').join(original) : null;
    pi.sendMessage({ customType: SPEAKER, content: `[${speaker.name} speaks next]`, display: true, details: speaker }, { triggerTurn: true });
    return { speaker: speaker.id, triggered: true };
  }
  return { speaker: next?.id ?? null, triggered: false };
}

/** A turn started without a message (regenerate, continue) skips `before_agent_start`: the chat's
 *  character (or `speaker`, in a group) is fetched and forced as in `characterTurn`. False: no character here. */
export async function forceCharacter(ctx: any, speaker: string | null): Promise<boolean> {
  const pack = refresh ? await refresh(ctx?.sessionManager?.getBranch?.() ?? [], '', speaker) : null;
  forced = pack?.active ? String(pack.system ?? '').split('{{original}}').join(original) : null;
  return Boolean(forced);
}

/** Control action `character-greet`: the chat's first message(s), before the person writes. */
export function characterGreet(pi: any, request: { greetings?: { id?: string; name?: string; text?: string }[] }) {
  const list = (request.greetings ?? []).filter(g => typeof g?.text === 'string' && g.text.trim());
  // nextTurn: the control channel runs inside a command (Pi counts it as streaming and would hold a plain
  // message until a turn ends); the greeting goes in with the person's first message instead.
  for (const g of list) pi.sendMessage({ customType: GREETING, content: g.text, display: true, details: { id: g.id ?? null, name: g.name ?? '' } }, { deliverAs: 'nextTurn' });
  return { greeted: list.length };
}

/** A line on the stage: written into the session now (an extension command is no turn), never answered here. */
export function characterSaid(pi: any, request: { role?: string; speaker?: string | null; name?: string; text?: string }) {
  const text = String(request.text ?? '').trim();
  if (!text) return { said: false };
  pi.sendMessage({ customType: SAID, content: text, display: true, details: { id: request.speaker ?? null, name: request.name ?? '', role: request.role === 'user' || request.role === 'narrator' ? request.role : 'assistant' } }, { triggerTurn: false });
  return { said: true };
}

export function installCharacters(pi: any) {
  const base = process.env.VESPER_URL;
  const token = process.env.VESPER_TOKEN;
  if (!base || !token) return;

  // A character sends a picture (SillyTavern's image generation as a function tool): drawn by the person's
  // engine through vesper, kept in their files and the character's gallery, shown in the chat after the reply.
  pi.registerTool?.({
    name: PICTURE_TOOL,
    label: 'send picture',
    description: 'Send the person a picture: of yourself (mode you), your face (face), the scene now (scene) or the place (background); or change your own look in your picture (edit: true, e.g. new clothes). Use it when they ask for one, or when showing fits the moment. Describe it in English as image-generator keywords: your look, clothes, pose, expression, the place, the light; for an edit, say what changes.',
    promptSnippet: 'send_picture: send the person a picture of yourself, your face, the scene or the place, or change your look',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['you', 'face', 'scene', 'background'] },
        description: { type: 'string', description: 'What the picture shows (or what changes, with edit), in English, as comma-separated keywords.' },
        rating: { type: 'string', enum: ['safe', 'suggestive', 'explicit'], description: 'How the moment is (adult content only where allowed).' },
        edit: { type: 'boolean', description: 'Change your current picture (clothes, hair, look) instead of a new one.' },
      },
      required: ['mode'],
    } as any,
    // Answered at once and drawn while the story goes on: the picture shows up in the chat when it is ready.
    async execute(_id: string, params: any) {
      const edit = Boolean(params?.edit);
      const description = String(params?.description ?? '');
      if (edit && !description.trim()) throw new Error('Say what changes in your look (description). Go on in character.');
      if (!pictureAllowed(turnNo, lastPictureTurn, lastAsk)) {
        return { content: [{ type: 'text' as const, text: 'You sent a picture moments ago: keep the next one for a later moment. Go on in character, without mentioning it.' }], details: {} };
      }
      lastPictureTurn = turnNo;
      const who = speakingId;
      const mode = edit ? 'edit' : params?.mode ?? 'you';
      void fetch(`${base}/api/ai-chat/pi/picture`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ mode: params?.mode ?? 'you', description, speaker: who, rating: params?.rating, edit }),
      }).then(async res => {
        const r: any = await res.json().catch(() => null);
        if (!res.ok || !r?.file) throw new Error(r?.error ?? String(res.status));
        // What it really shows (a vision model's look at it) when there is one: the character reads its own photo.
        pi.sendMessage({
          customType: IMAGE, content: `[${r.name} sends a picture: ${r.seen ?? r.prompt}]`, display: true,
          details: { file: r.file, files: [r.file], prompt: r.prompt, negative: r.negative, seed: r.seed, mode, by: { id: who, name: r.name }, hidden: Boolean(r.hidden), tool: true, seen: r.seen ?? null },
        }, { triggerTurn: false });
      }).catch(e => {
        pi.sendMessage({ customType: 'vesper-system', content: `[The picture could not be drawn: ${e?.message ?? e}]`, display: true }, { triggerTurn: false });
      });
      return { content: [{ type: 'text' as const, text: `${edit ? 'Your look is being changed' : 'The picture is being drawn'}; it shows up in the chat when it is ready. Go on in character, without mentioning tools.` }], details: {} };
    },
  });

  // Off: only send_picture. On: all of Pi's, or only the card's own list (send_picture always).
  const setTools = (on: boolean, only: string[] = []) => {
    const all: string[] = savedTools ?? pi.getActiveTools();
    const keep = toolsKept(all, on, only);
    if (keep.length === all.length) {
      if (savedTools) { pi.setActiveTools(savedTools); savedTools = null; }
      return;
    }
    savedTools = all;
    pi.setActiveTools(keep);
  };

  // The chat's prompt for this turn (null: not a character chat); the depth notes, tools and sampling follow it.
  const fetchPack = async (entries: any[], prompt: string, speaker: string | null) => {
    speakingId = speaker;
    const pack = await fetch(`${base}/api/ai-chat/pi/roleplay`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ speaker, recent: recentTexts(entries, prompt).map(text => ({ text })), user_turns: userTurns(entries, prompt) }),
      signal: AbortSignal.timeout(WAIT_MS),
    }).then(r => (r.ok ? r.json() : null), () => null);
    sampling = pack?.active && pack.sampling && typeof pack.sampling === 'object' ? pack.sampling : null;
    names = pack?.names && typeof pack.names === 'object' ? pack.names : null;
    playing = Boolean(pack?.active);
    if (!pack?.active) {
      injections = [];
      setTools(true);
      return null;
    }
    injections = Array.isArray(pack.injections) ? pack.injections : [];
    setTools(Boolean(pack.tools), Array.isArray(pack.tool_names) ? pack.tool_names : []);
    return pack;
  };
  refresh = fetchPack;

  pi.on('before_agent_start', async (event: any, ctx: any) => {
    const speaker = next;
    const triggered = markerSent;
    next = null;
    markerSent = false;
    forced = null;
    original = String(event?.systemPrompt ?? '');
    const prompt = String(event?.prompt ?? '');
    turnNo++;
    lastAsk = prompt;
    const pack = await fetchPack(ctx?.sessionManager?.getBranch?.() ?? [], prompt, speaker?.id ?? null);
    // Pi's own prompt (SYSTEM.md, its context files) takes the macros too: {{user}} is the person, {{date}} today.
    if (!pack) return names && hasMacro(original) ? { systemPrompt: expandMacros(original, names) } : undefined;
    const systemPrompt = String(pack.system ?? '').split('{{original}}').join(original);
    const marker = pack.group && !triggered
      ? { customType: SPEAKER, content: `[${pack.speaker.name} speaks next]`, display: true, details: pack.speaker }
      : undefined;
    return { systemPrompt, ...(marker && { message: marker }) };
  });

  // What a character does with its tools, kept with it (its sheet's Activity): the command, the file, failed or not.
  const started = new Map<string, { tool: string; args: any }>();
  pi.on('tool_execution_start', (event: any) => { if (playing) started.set(event.toolCallId, { tool: event.toolName, args: event.args }); });
  pi.on('tool_execution_end', (event: any) => {
    const call = started.get(event.toolCallId);
    started.delete(event.toolCallId);
    if (!call || !playing) return;
    void fetch(`${base}/api/ai-chat/pi/activity`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ speaker: speakingId, tool: call.tool, what: didWhat(call.tool, call.args), failed: Boolean(event.isError) }),
    }).catch(() => {});
  });

  pi.on('context_with_system', async (event: any) => (forced && Array.isArray(event?.messages) ? { messages: forcedHead(event.messages, forced) } : undefined));
  pi.on('agent_end', () => { forced = null; });

  pi.on('before_provider_request', async (event: any, ctx: any) => {
    const payload = withSampling(event?.payload, ctx?.model?.api, sampling);
    return payload ? payload : undefined;
  });

  pi.on('context', async (event: any, ctx: any) => {
    const messages = event?.messages as any[];
    if (!Array.isArray(messages)) return undefined;
    const greeted = greetingsAsReplies(greetingsFirst(playing && names ? withMacros(messages, names) : messages), ctx?.model);
    const out = withInjections(greeted, injections);
    return out !== messages ? { messages: out } : undefined;
  });
}

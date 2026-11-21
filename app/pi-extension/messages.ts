// Message tools, as SillyTavern has them, on Pi's own session tree:
// - edit a message (the person's, or the model's text and thinking), hide it from the prompt, show it
//   again, delete it: Pi's context edits — the model reads the change from the next turn, nothing is
//   asked again, no branch is made;
// - regenerate the last reply from the person's very message (no new message: the old reply stays as
//   a branch, a swipe), and continue a reply (the model picks up its own words);
// - a literal system message (role `system` for the model), a comment the model never reads, a line
//   written as the character (a greeting-like message, a reply for the model).
// Control actions (vesper-session-control.ts): message-edit, message-hide, message-delete,
// message-regenerate, message-continue, message-insert. A continuation with `live` is a step of a
// character's life: its own last words are given back to llama.cpp with a new paragraph begun (no
// message, no order), it writes that paragraph and ends when it will; the words come as a reply of
// their own. (A banned end of turn degenerates once the model is done: "加油！加油！…".)
import { readFile, writeFile } from 'node:fs/promises';
import { forceCharacter, GREETING, IMAGE, injectionsNow, SAID, SPEAKER, type Injection } from './characters.ts';
import { nextTurnThinking } from './reasoning-control.ts';

/** A message the model reads with the system role. */
export const SYSTEM = 'vesper-system';
/** A note for the person, never for the model. */
export const COMMENT = 'vesper-comment';
/** Not shown, never read: refreshes Pi's context after an edit, starts a turn without a message. */
export const MARK = 'vesper-mark';
/** Which messages are hidden from the prompt, deleted, or merged into the one they continued. */
export const STATE = 'vesper-message-state';
/** A picture's swipes: its files and the one shown. */
export const IMAGE_STATE = 'vesper-image-state';

const blocksOf = (content: any): any[] => (typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []);
export const textOf = (content: any) => blocksOf(content).filter(b => b?.type === 'text').map(b => b.text).join('\n');
export const thinkingOf = (content: any) => blocksOf(content).filter(b => b?.type === 'thinking').map(b => b.thinking ?? '').join('\n');

/** A message's content with its text (and, given, its thinking) changed; images and tool calls stay. */
export function editedContent(original: any, text?: string, thinking?: string, images = true): any {
  if (typeof original === 'string') return text ?? original;
  const blocks = blocksOf(original);
  const out: any[] = [];
  if (thinking !== undefined && thinking.trim()) out.push({ type: 'thinking', thinking });
  else if (thinking === undefined) out.push(...blocks.filter(b => b?.type === 'thinking'));
  // images false: a picture replaced by what it shows (its caption, in the text).
  out.push(...blocks.filter(b => b?.type !== 'thinking' && b?.type !== 'text' && (images || b?.type !== 'image')));
  const said = text ?? textOf(original);
  if (said) out.push({ type: 'text', text: said });
  return out;
}

/** A reply and its continuation as one: llama.cpp may give back the words it was continuing. */
export function merged(before: string, after: string): string {
  if (!after.trim()) return before;
  if (after.startsWith(before.trimEnd())) return after;
  const glue = /\s$/.test(before) || /^[\s,.;:!?)\]]/.test(after) ? '' : ' ';
  return `${before}${glue}${after}`;
}

/** A life step's most words (it mostly ends sooner, on its own). */
export const LIVE_TOKENS = 400;

/** The reply being continued, with a new paragraph begun: the model goes on, rather than ending at once. */
export function withNewParagraph(message: any, marker = ''): any {
  // A jump in time (life mode) opens the paragraph: "*Three days later.*", written as the story's own.
  const open = marker ? `\n\n*${marker}*\n\n` : '\n\n';
  if (typeof message?.content === 'string') return { ...message, content: `${message.content.trimEnd()}${open}` };
  if (!Array.isArray(message?.content)) return message;
  const at = message.content.map((b: any) => b?.type).lastIndexOf('text');
  if (at < 0) return message;
  return { ...message, content: message.content.map((b: any, i: number) => (i === at ? { ...b, text: `${b.text.trimEnd()}${open}` } : b)) };
}

/** A life step's words, its time jump (the prefill the model went on from) first when it has one. */
export const withMarker = (words: string, marker = '') => (words && marker && !words.includes(marker) ? `*${marker}*\n\n${words}` : words);

/** A forced continuation cut at its last sentence's (or paragraph's) end: the rest is written again next step. */
export function atSentenceEnd(text: string): string {
  let cut = -1;
  for (const m of text.matchAll(/[.!?…。！？]+["'”’»)\]*_~]*(?=\s|$)|\n\s*\n/g)) cut = m[0].trim() ? m.index + m[0].length : m.index;
  return (cut > text.length * 0.3 ? text.slice(0, cut) : text).trim();
}

/** llama.cpp gives back the words it was continuing: only the new ones. */
export function withoutEcho(prefill: string, said: string): string {
  const head = prefill.trimEnd();
  return head && said.startsWith(head) ? said.slice(head.length) : said;
}

const plainText = (c: any) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('\n') : '');

/** Replies in a row (a life's steps) read as one: chat templates want the roles to take turns. */
export function joinedReplies(messages: any[]): any[] {
  const plain = (m: any) => m?.role === 'assistant' && !blocksOf(m.content).some(b => b?.type === 'toolCall');
  const out: any[] = [];
  for (const m of messages) {
    const prev = out[out.length - 1];
    if (plain(m) && plain(prev)) out[out.length - 1] = { ...prev, content: [{ type: 'text', text: `${textOf(prev.content).trimEnd()}\n\n${textOf(m.content).trimStart()}` }] };
    else out.push(m);
  }
  return out;
}

/** What the model reads (the `context` hook): marks and comments out. */
export const withoutMarks = (messages: any[]) => messages.filter(m => !(m?.role === 'custom' && (m.customType === MARK || m.customType === COMMENT || (m.customType === IMAGE && (m.details?.hidden || m.details?.tool)))));

/** Marks a system message on its way through an OpenAI-compatible request (see `inPlace`). */
export const SENTINEL = '\u2063vesper-system\u2063';

/** Then, last of all (`context_with_system`: other extensions' `context` hooks never see system messages and
 *  would drop new ones): system messages as the system — for an OpenAI-compatible server, a marked message
 *  that `inPlace` turns into a system one where it stands (pi-ai would fold every system message into the
 *  head there) — and, continuing, the reply being continued last. */
export function forModel(messages: any[], continuing = false, openai = false): any[] {
  const out = joinedReplies(withoutMarks(messages).map(m => {
    if (m?.role !== 'custom' || m.customType !== SYSTEM) return m;
    const text = textOf(m.content);
    return openai ? { ...m, content: [{ type: 'text', text: `${SENTINEL}${text}` }] } : { role: 'system', content: [{ type: 'text', text }], timestamp: m.timestamp };
  }));
  if (!continuing) return out;
  const last = out.map(m => m?.role).lastIndexOf('assistant');
  if (last < 0 || last === out.length - 1) return out;
  return [...out.slice(0, last), ...out.slice(last + 1), out[last]];
}

/** An OpenAI-compatible request with its marked messages as system messages, in place (llama.cpp takes them). */
export function inPlace(payload: any): any {
  if (!Array.isArray(payload?.messages)) return undefined;
  let changed = false;
  const messages = payload.messages.map((m: any) => {
    const text = m?.role === 'user' ? plainText(m.content) : '';
    if (!text.startsWith(SENTINEL)) return m;
    changed = true;
    return { role: 'system', content: text.slice(SENTINEL.length) };
  });
  return changed ? { ...payload, messages } : undefined;
}

/** The message entries on the active branch, oldest first. */
const branchOf = (ctx: any): any[] => ctx?.sessionManager?.getBranch?.() ?? [];

/** Pi's effective user text BEFORE navigating away from an edited branch.
 *  A context_edit is a later entry; reading getEntry(id).message alone loses it.
 *  For a target outside the current branch use its original stored content. */
export function editorTextForUser(ctx: any, id: string): string | null {
  const entry = ctx?.sessionManager?.getEntry?.(id);
  if (entry?.type !== 'message' || entry.message?.role !== 'user') return null;
  const active = branchOf(ctx).some(e => e.id === id);
  const content = active ? current(ctx, id) : undefined;
  return textOf(content ?? entry.message.content);
}

export type MessageEditMode = 'replace' | 'prepend' | 'append';
/** Compose an edit from the effective message text, not the original message. */
export function composeMessageText(original: string, change: string, mode: MessageEditMode = 'replace'): string {
  if (mode === 'replace') return change;
  if (mode !== 'append' && mode !== 'prepend') throw new Error('message.invalid_edit_mode');
  if (!change.trim()) throw new Error('message.empty');
  if (!original) return change;
  return mode === 'append' ? `${original.trimEnd()}\n\n${change.trimStart()}`
    : `${change.trimEnd()}\n\n${original.trimStart()}`;
}
const lastOf = (ctx: any, role: string) => [...branchOf(ctx)].reverse().find(e => e.type === 'message' && e.message?.role === role);

/** The content a message shows now (its last edit on the branch, else its own). */
function current(ctx: any, id: string): any {
  const edit = [...branchOf(ctx)].reverse().find(e => e.type === 'context_edit' && e.targetId === id);
  if (edit) return edit.replacement?.content ?? null;
  const entry = ctx.sessionManager.getEntry(id);
  return entry?.type === 'message' ? entry.message.content : entry?.content;
}

let continuing: { targetId: string; text: string; live?: boolean; prefill?: string; marker?: string } | null = null;

/** A request as the inspector shows it: every picture's bytes as a short tag (the rest as it went). */
export function forInspection(payload: unknown): unknown {
  return JSON.parse(JSON.stringify(payload ?? null, (key, v) =>
    typeof v === 'string' && v.length > 300 && (v.startsWith('data:') || key === 'data') ? `[picture, ${Math.round(v.length * 0.75 / 1024)} KB]` : v));
}

export interface Origin { kind: string; entryId?: string }

/** Where each message of a request comes from (the inspector's "why it is here"), and the entry behind it
 *  when there is one (so the inspector can hide it): the prompt, a depth note (by its source), the person,
 *  a reply, a greeting, a picture's line, an inserted system message, a tool's call or result. */
export function originsOf(payload: any, entries: any[], notes: Injection[]): Origin[] {
  const kinds: Record<string, string> = { [GREETING]: 'greeting', [IMAGE]: 'picture', [SYSTEM]: 'inserted', [SPEAKER]: 'speaker', [SAID]: 'said' };
  const kindOf = (e: any) => (e?.type === 'message' ? (e.message?.role === 'user' ? 'you' : 'reply') : kinds[e?.customType] ?? 'custom');
  const known = new Map<string, Origin>();
  for (const e of entries) {
    if (e?.type === 'message' && (e.message?.role === 'user' || e.message?.role === 'assistant')) known.set(textOf(e.message.content).trim(), { kind: kindOf(e), entryId: e.id });
    else if (e?.type === 'custom_message') known.set(textOf(e.content).trim(), { kind: kindOf(e), entryId: e.id });
    else if (e?.type === 'context_edit' && e.replacement) {
      const target = entries.find(x => x.id === e.targetId);
      if (target) known.set(textOf(e.replacement.content).trim(), { kind: kindOf(target), entryId: target.id });
    }
  }
  const list: any[] = [...(payload?.system ? [{ role: 'system', content: payload.system }] : []), ...(payload?.messages ?? [])];
  return list.map((m, i): Origin => {
    const text = plainText(m?.content).replace(SENTINEL, '').trim();
    if (m?.role === 'tool') return { kind: 'tool_result' };
    if (m?.tool_calls?.length) return { kind: 'tool_call' };
    const note = notes.find(n => n.text.trim() === text);
    if (note) return { kind: note.source ?? 'note' };
    if (m?.role === 'system') return i === 0 ? { kind: 'prompt' } : known.get(text) ?? { kind: 'inserted' };
    return known.get(text) ?? { kind: m?.role === 'assistant' ? 'joined' : 'other' };
  });
}

let lastRequest: { at: number; model: string; payload: unknown; origins?: Origin[] } | null = null;
/** Where a chat's last request is kept on disk (next to its session): the inspector reads it after a restart too. */
const keptRequest = (ctx: any) => { const file = ctx?.sessionManager?.getSessionFile?.(); return file ? `${file}.last-request.json` : null; };

export function installMessages(pi: any) {
  // After an edit, Pi's in-memory context is rebuilt from the session (a message appended when idle does it).
  const refresh = () => pi.sendMessage({ customType: MARK, content: '', display: false }, { triggerTurn: false });
  const edit = (ctx: any, id: string, content: any) => ctx.sessionManager.appendContextEdit(id, content === null ? null : { content });
  const mark = (state: Record<string, unknown>) => pi.appendEntry(STATE, state);

  pi.on('context', async (event: any) => (Array.isArray(event?.messages) ? { messages: withoutMarks(event.messages) } : undefined));
  pi.on('context_with_system', async (event: any, ctx: any) => (Array.isArray(event?.messages) ? { messages: forModel(event.messages, Boolean(continuing), ctx?.model?.api === 'openai-completions') } : undefined));
  pi.on('before_provider_request', async (event: any, ctx: any) => {
    if (ctx?.model?.api !== 'openai-completions') return undefined;
    const placed = inPlace(event?.payload);
    if (!continuing) return placed;
    // A continuation: the reply being continued goes last, as the model's own unfinished words.
    // The edited text is forced into that assistant prefill, and its thinking is left out, so the
    // model continues the final answer instead of treating the edit as a new prompt or thinking again.
    const payload = placed ?? event?.payload;
    const messages: any[] = payload?.messages ?? [];
    const last = messages[messages.length - 1];
    if (last?.role !== 'assistant') return placed;
    const continued = editedContent(last.content, continuing.text, '', true);
    const opened = withNewParagraph({ ...last, content: continued }, continuing.live ? continuing.marker : undefined);
    continuing.prefill = plainText(opened.content);
    return continuing.live
      ? { ...payload, messages: [...messages.slice(0, -1), opened], max_tokens: LIVE_TOKENS }
      : { ...payload, messages: [...messages.slice(0, -1), opened] };
  });

  // A continuation ends: it joins the reply it continued, and leaves the conversation.
  pi.on('agent_end', async (_event: any, ctx: any) => {
    const job = continuing;
    continuing = null;
    nextTurnThinking(null);
    if (!job) return;
    const reply = lastOf(ctx, 'assistant');
    if (!reply || reply.id === job.targetId) return;
    if (job.live) {
      // A step of its own: the new words only, to a sentence's end (none: the step leaves no reply).
      const said = textOf(reply.message.content);
      const fresh = withMarker(atSentenceEnd(withoutEcho(job.prefill ?? job.text, said)), job.marker);
      if (fresh === said) return;
      edit(ctx, reply.id, fresh ? editedContent(reply.message.content, fresh) : null);
      if (!fresh) mark({ deleted: reply.id });
      refresh();
      return;
    }
    const before = ctx.sessionManager.getEntry(job.targetId);
    edit(ctx, job.targetId, editedContent(current(ctx, job.targetId) ?? before?.message?.content, merged(job.text, textOf(reply.message.content))));
    edit(ctx, reply.id, null);
    mark({ merged: reply.id, into: job.targetId });
    refresh();
  });

  return {
    /** Keeps the last request as it goes to the model: installed after every extension that changes it. */
    watchPrompt() {
      pi.on('before_provider_request', async (event: any, ctx: any) => {
        const origins = originsOf(event?.payload, branchOf(ctx), injectionsNow());
        lastRequest = { at: Date.now(), model: `${ctx?.model?.provider ?? ''}/${ctx?.model?.id ?? ''}`, payload: forInspection(event?.payload), origins };
        const file = keptRequest(ctx);
        if (file) writeFile(file, JSON.stringify(lastRequest)).catch(() => {});
        return undefined;
      });
    },
    async run(action: string, request: any, ctx: any): Promise<unknown> {
      const id = String(request.targetId ?? '');
      switch (action) {
        case 'prompt-last': {
          if (lastRequest) return lastRequest;
          const file = keptRequest(ctx);
          return (file && (await readFile(file, 'utf8').then(JSON.parse, () => null))) ?? { none: true };
        }
        case 'message-edit': {
          const entry = ctx.sessionManager.getEntry(id);
          if (!entry || !branchOf(ctx).some(e => e.id === id)) throw new Error('message.not_found_on_branch');
          const mode: MessageEditMode | 'restore' = request.mode ?? 'replace';
          if (mode === 'restore') {
            edit(ctx, id, entry.type === 'message' ? entry.message.content : entry.content);
            mark({ restored: id, shown: id });
            refresh();
            return { restored: id };
          }
          const was = current(ctx, id);
          if (was === undefined || was === null) throw new Error('message.hidden');
          const replacement = composeMessageText(textOf(was), String(request.text ?? ''), mode);
          edit(ctx, id, editedContent(was, replacement, request.thinking, request.images !== false));
          mark({ shown: id, edited: id });
          refresh();
          return { edited: id, mode };
        }
        case 'message-hide': {
          const entry = ctx.sessionManager.getEntry(id);
          if (!entry) throw new Error('message.not_found');
          if (request.hidden === false) {
            const last = [...branchOf(ctx)].reverse().find(e => e.type === 'context_edit' && e.targetId === id && e.replacement);
            edit(ctx, id, last?.replacement?.content ?? (entry.type === 'message' ? entry.message.content : entry.content));
            mark({ shown: id });
          } else {
            edit(ctx, id, null);
            mark({ hidden: id });
          }
          refresh();
          return { hidden: request.hidden !== false };
        }
        case 'message-delete': {
          if (!ctx.sessionManager.getEntry(id)) throw new Error('message.not_found');
          edit(ctx, id, null);
          mark({ deleted: id });
          refresh();
          return { deleted: id };
        }
        case 'message-regenerate': {
          // From the person's very message: the leaf goes back to it, a turn starts with no new message.
          const from = id || lastOf(ctx, 'user')?.id;
          if (!from) throw new Error('message.nothing_to_regenerate');
          ctx.sessionManager.branch(from);
          refresh();
          await forceCharacter(ctx, request.speaker ?? null);
          pi.sendMessage({ customType: MARK, content: '', display: false, details: { regenerate: from } }, { triggerTurn: true });
          return { regenerating: from };
        }
        case 'message-continue': {
          const reply = id ? ctx.sessionManager.getEntry(id) : lastOf(ctx, 'assistant');
          if (!reply || reply.message?.role !== 'assistant') throw new Error('message.nothing_to_continue');
          const content = current(ctx, reply.id) ?? reply.message.content;
          const job = { targetId: reply.id, text: textOf(content), live: Boolean(request.live), marker: request.live && typeof request.marker === 'string' ? request.marker.slice(0, 80) : undefined };
          continuing = job;
          // Continue is a prefill of the answer already there: no new user prompt, no new thinking turn.
          nextTurnThinking(false);
          try {
            await forceCharacter(ctx, request.speaker ?? null);
            pi.sendMessage({ customType: MARK, content: '', display: false, details: { continue: reply.id, ...(request.live && { live: true }) } }, { triggerTurn: true });
          } catch (e) {
            if (continuing === job) continuing = null;
            nextTurnThinking(null);
            throw e;
          }
          return { continuing: reply.id, live: Boolean(request.live) };
        }
        case 'message-insert': {
          // A system message, a comment, or a line as the character (a greeting reads as its reply).
          if (request.kind === 'image-state') {
            // Each version's own prompt (a version redrawn with a change differs from the first).
            pi.appendEntry(IMAGE_STATE, { target: request.targetId, files: request.files ?? [], at: request.at ?? 0, ...(Array.isArray(request.prompts) && { prompts: request.prompts }) });
            return { inserted: IMAGE_STATE };
          }
          const text = String(request.text ?? '').trim();
          if (!text) throw new Error('message.empty');
          const kind = ({ comment: COMMENT, character: GREETING, image: IMAGE, user: SAID } as Record<string, string>)[request.kind] ?? SYSTEM;
          const details = kind === GREETING ? { id: request.speaker ?? null, name: request.name ?? '' }
            : kind === IMAGE ? request.details ?? {}
            : kind === SAID ? { id: null, name: request.name ?? '', role: 'user' } : undefined;
          pi.sendMessage({ customType: kind, content: text, display: true, details }, { triggerTurn: false });
          return { inserted: kind };
        }
      }
      return undefined;
    },
  };
}

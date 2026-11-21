// Who speaks in a group chat (SillyTavern's reply orders) and who said what.
//   manual   nobody on their own: the person picks (an empty send picks one at random);
//   natural  the members named in the last message (whole words), then each
//            by their talkativeness, else one at random;
//   list     every member, in the group's order;
//   pooled   one who has not spoken since the person's last message.
// Muted members never speak on their own; a forced one always may.
// Pure, no UI: `rand` gives 0..1.
import { withoutPictureAsk } from './pictureAsk.ts';

export type Strategy = 'manual' | 'natural' | 'list' | 'pooled';

export interface Member { id: string; name: string; muted: boolean; talkativeness: number }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Members named in `text`: any word of their name, as a whole word, any case. */
export function mentioned(text: string, members: Member[]): string[] {
  return members.filter(m => m.name.split(/\s+/).filter(w => w.length > 1).some(word =>
    new RegExp(`(^|[^\\p{L}\\p{N}_])${escape(word)}($|[^\\p{L}\\p{N}_])`, 'iu').test(text))).map(m => m.id);
}

function pickOne<T>(list: T[], rand: () => number): T | undefined {
  return list.length ? list[Math.min(list.length - 1, Math.floor(rand() * list.length))] : undefined;
}

export interface Turn {
  strategy: Strategy;
  members: Member[];
  /** The message that starts the round (the person's, or the last reply in auto mode). */
  text: string;
  /** Who wrote `text` (a member id), or null for the person. */
  lastSpeaker: string | null;
  allowSelf: boolean;
  /** Members who spoke since the person's last message (pooled). */
  spoken: string[];
  rand: () => number;
  /** An empty send: someone answers even in manual. */
  empty?: boolean;
}

/** The members who answer, in order. */
export function speakers(t: Turn): string[] {
  const awake = t.members.filter(m => !m.muted);
  // A member does not answer its own message, unless the group allows it.
  const may = awake.filter(m => t.allowSelf || m.id !== t.lastSpeaker);
  const pool = may.length ? may : awake;
  const random = () => { const one = pickOne(pool, t.rand); return one ? [one.id] : []; };
  switch (t.strategy) {
    case 'manual':
      return t.empty ? random() : [];
    case 'list':
      return pool.map(m => m.id);
    case 'pooled': {
      const fresh = pool.filter(m => !t.spoken.includes(m.id));
      const one = pickOne(fresh.length ? fresh : pool, t.rand);
      return one ? [one.id] : [];
    }
    default: {
      const named = mentioned(t.text, pool);
      const shuffled = pool.map(m => [t.rand(), m] as const).sort((a, b) => a[0] - b[0]).map(([, m]) => m);
      const chatty = shuffled.filter(m => !named.includes(m.id) && m.talkativeness > 0 && t.rand() < m.talkativeness).map(m => m.id);
      const all = [...named, ...chatty];
      return all.length ? all : random();
    }
  }
}

export interface Said { role: string; customType?: string; details?: any }

/** A line of a separate-minds stage (the person's or a member's, written by vesper). */
export const isSaid = (m: Said) => m.role === 'custom' && m.customType === 'vesper-said';
/** Who wrote a message, as a chat sees it: stage lines count as the person's or a reply. */
export const roleOf = (m: Said) => (isSaid(m) ? (m.details?.role === 'user' || m.details?.role === 'narrator' ? m.details.role : 'assistant') : m.role);

/** For each message, the member who wrote it: a speaker marker names the
 *  next reply; greetings name themselves; `solo` names every reply. */
export function attribute(messages: Said[], solo: { id: string; name: string } | null): ({ id: string | null; name: string } | null)[] {
  let next: { id: string | null; name: string } | null = null;
  return messages.map(m => {
    if (m.role === 'custom' && m.customType === 'vesper-speaker') {
      next = { id: m.details?.id ?? null, name: String(m.details?.name ?? '') };
      return null;
    }
    if (m.role === 'custom' && m.customType === 'vesper-greeting') return { id: m.details?.id ?? solo?.id ?? null, name: String(m.details?.name || solo?.name || '') };
    if (roleOf(m) === 'assistant' && isSaid(m)) return { id: m.details?.id ?? null, name: String(m.details?.name ?? '') };
    if (roleOf(m) === 'user' || roleOf(m) === 'narrator') {
      next = null;
      return null;
    }
    if (m.role === 'assistant') return next ?? solo;
    return null;
  });
}

/** Members who replied since the person's last message. */
export function spokenSinceUser(messages: Said[]): string[] {
  const who = attribute(messages, null);
  const lastUser = messages.map(roleOf).lastIndexOf('user');
  return [...new Set(who.slice(lastUser + 1).flatMap(w => (w?.id ? [w.id] : [])))];
}

/** Pi files a chat's greetings after the person's first message (they go in with it): shown before it. */
export function greetingsFirst<T extends Said>(messages: T[]): T[] {
  const first = messages.findIndex(m => m.role === 'user');
  if (first < 0) return messages;
  let end = first + 1;
  while (end < messages.length && messages[end].role === 'custom' && messages[end].customType === 'vesper-greeting') end++;
  if (end === first + 1) return messages;
  return [...messages.slice(0, first), ...messages.slice(first + 1, end), messages[first], ...messages.slice(end)];
}

/** Who {{user}} is (as crate characters/binding.rs `persona_for`): the chat's lock, the character's / group's, the default. */
export function personaFor<P extends { id: string; favorite: boolean; data: { links?: string[] } }>(personas: P[], locked: string | null | undefined, target: string | null | undefined): P | undefined {
  return (locked ? personas.find(p => p.id === locked) : undefined)
    ?? (target ? personas.find(p => p.data.links?.includes(target)) : undefined)
    ?? personas.find(p => p.favorite);
}

export interface Line { name: string; isUser: boolean; text: string; at?: number }

/** The chat as said, in order (greetings first): for an export. */
export function chatLines(messages: Said[], solo: { id: string; name: string } | null, you: string, textOf: (m: any) => string): Line[] {
  const shown = greetingsFirst(messages);
  const who = attribute(shown, solo);
  return shown.flatMap((m: any, i) => {
    const isUser = roleOf(m) === 'user';
    if (!isUser && !who[i]) return [];
    const text = textOf(m).trim();
    return text ? [{ name: isUser ? you : who[i]!.name, isUser, text, at: m.timestamp }] : [];
  });
}

const said = (m: Said) => m.role === 'user' || m.role === 'assistant' || isSaid(m) || (m.role === 'custom' && m.customType === 'vesper-greeting');

/** A traditional visual novel shows only the last line (with the marker naming its speaker). */
export function lastSaid<T extends Said>(messages: T[]): T[] {
  let i = messages.length - 1;
  while (i >= 0 && !said(messages[i])) i--;
  if (i < 0) return messages;
  const marker = messages[i - 1];
  return messages.slice(marker?.role === 'custom' && marker.customType === 'vesper-speaker' ? i - 1 : i);
}

/** A message's text (its text blocks; thinking left out). */
// A reply's own picture line (written by the character) is never part of what it said.
export const textOf = (m: any): string => withoutPictureAsk(typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.flatMap((b: any) => (b?.type === 'text' ? [b.text] : [])).join('\n') : '');

/** What a member's own Pi hears on its turn: what was said since it last spoke ("[Name]: text"),
 *  everything when it is new (its own lines marked). Who is in the room is in its scenario (crate minds.rs). */
export function catchUp(messages: Said[], member: { id: string; name: string }, you: string, text: (m: any) => string, fresh: boolean): string {
  const who = attribute(messages, null);
  let last = -1;
  if (!fresh) who.forEach((w, i) => { if (w?.id === member.id) last = i; });
  const lines = messages.slice(last + 1).flatMap((m, j) => {
    const said = text(m).trim();
    if (!said) return [];
    if (roleOf(m) === 'user') return [`[${you}]: ${said}`];
    if (roleOf(m) === 'narrator') return [`[Narrator]: ${said}`];
    const w = who[last + 1 + j];
    if (!w?.id) return [];
    return [w.id === member.id ? `[${w.name} (you)]: ${said}` : `[${w.name}]: ${said}`];
  });
  return lines.join('\n\n') || `(…${member.name}'s turn.)`;
}

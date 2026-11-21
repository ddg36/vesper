// What the message tools (pi-extension/messages.ts) left on a session's
// branch, read back for the page: each message's edited content (Pi's
// context edits), the ones hidden from the prompt (still shown, dimmed), the
// ones deleted or merged into the reply they continued (not shown); and a
// reply's swipes — the other replies to the same message of the person.

export const STATE = 'vesper-message-state';
export const IMAGE_STATE = 'vesper-image-state';

export interface Edits {
  /** Entry id → its content now (null: out of the model's context). */
  content: Map<string, any>;
  hidden: Set<string>;
  gone: Set<string>;
  edited: Set<string>;
  /** A picture message's swipes: its files and the one shown. */
  images: Map<string, { files: string[]; at: number; prompts?: string[] }>;
}

/** The edits along a branch (oldest first): the last word on each message wins. */
export function editsOf(path: any[]): Edits {
  const out: Edits = { content: new Map(), hidden: new Set(), gone: new Set(), edited: new Set(), images: new Map() };
  for (const e of path) {
    if (e?.type === 'context_edit') out.content.set(e.targetId, e.replacement === null ? null : e.replacement?.content);
    if (e?.type === 'custom' && e.customType === IMAGE_STATE && e.data?.target) out.images.set(e.data.target, { files: e.data.files ?? [], at: e.data.at ?? 0, ...(Array.isArray(e.data.prompts) && { prompts: e.data.prompts }) });
    if (e?.type === 'custom' && e.customType === STATE) {
      const d = e.data ?? {};
      if (d.hidden) out.hidden.add(d.hidden);
      if (d.shown) out.hidden.delete(d.shown);
      if (d.deleted) out.gone.add(d.deleted);
      if (d.merged) out.gone.add(d.merged);
      if (d.edited) out.edited.add(d.edited);
      if (d.restored) {
        out.edited.delete(d.restored);
        out.hidden.delete(d.restored);
        out.gone.delete(d.restored);
      }
    }
  }
  return out;
}

/** A message as the page shows it: its edit applied, and marked hidden / edited. */
export function shown<T extends { entryId?: string; content?: any }>(message: T, edits: Edits): (T & { hidden?: boolean; edited?: boolean }) | null {
  const id = message.entryId;
  const swiped = id ? edits.images.get(id) : undefined;
  if (swiped) message = { ...message, details: { ...(message as any).details, ...swiped } };
  if (!id || (!edits.content.has(id) && !edits.edited.has(id))) return message;
  if (edits.gone.has(id)) return null;
  const now = edits.content.get(id);
  const hidden = edits.hidden.has(id) || now === null;
  return { ...message, ...(now != null && { content: now }), hidden: hidden || undefined, edited: edits.edited.has(id) || undefined };
}

const isMessage = (e: any, role: string) => e?.type === 'message' && e.message?.role === role;

/** The replies to the same message of the person as `id` (first replies only), oldest first, and which one `id` is. */
export function swipesOf(entries: any[], id: string): { ids: string[]; at: number } | null {
  const byId = new Map(entries.map(e => [e.id, e]));
  // The person's message a reply answers, if the reply is the first one after it.
  const asks = (e: any): string | null => {
    for (let p = byId.get(e.parentId); p; p = byId.get(p.parentId)) {
      if (isMessage(p, 'user')) return p.id;
      if (isMessage(p, 'assistant')) return null;
    }
    return null;
  };
  const target = byId.get(id);
  if (!isMessage(target, 'assistant')) return null;
  const user = asks(target);
  if (!user) return null;
  const ids = entries.filter(e => isMessage(e, 'assistant') && asks(e) === user).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)).map(e => e.id);
  return ids.length > 1 ? { ids, at: ids.indexOf(id) } : null;
}

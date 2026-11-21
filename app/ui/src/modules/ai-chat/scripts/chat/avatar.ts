// The assistant's avatar in the chat: the person picks its images (one per
// state, and per state and mood if they like; kept on the server, never in
// the code) and the chat says which state it is in. Pure: tested in
// avatar.test.ts; useAvatar.ts talks to /api/ai-chat/avatar.

export const STATES = ['ready', 'thinking', 'speaking', 'working', 'listening', 'error', 'sleeping'] as const;
export const MOODS = ['neutral', 'happy', 'sad', 'surprised', 'focused', 'annoyed', 'curious'] as const;
export type AvatarState = (typeof STATES)[number];
export type AvatarMood = (typeof MOODS)[number];
export interface AvatarConfig { name: string; images: Record<string, string> }

/** The image for a state and mood: that exact pair, else the state's own,
 *  else the ready one; none means the face drawn in code. */
export function imageFor(images: Record<string, string>, state: AvatarState, mood: AvatarMood): string | null {
  return images[`${state}:${mood}`] ?? images[state] ?? images.ready ?? null;
}

interface Seen {
  busy: boolean;
  messages: { role: string; content: string | { type: string }[]; errorMessage?: string; stopReason?: string }[];
  tools: Record<string, { status: string }>;
}

/** What the assistant is doing, from what the chat shows: a tool running
 *  (working), thinking or writing its answer, a failed last answer (error),
 *  the person typing (listening), or ready. */
export function stateOf(t: Seen, typing: boolean): AvatarState {
  const last = [...t.messages].reverse().find(m => m.role === 'assistant');
  if (t.busy) {
    if (Object.values(t.tools).some(x => x.status === 'running')) return 'working';
    const blocks = Array.isArray(last?.content) ? last!.content : [];
    return blocks[blocks.length - 1]?.type === 'text' ? 'speaking' : 'thinking';
  }
  if (last && last.stopReason !== 'aborted' && (last.errorMessage || last.stopReason === 'error')) return 'error';
  return typing ? 'listening' : 'ready';
}

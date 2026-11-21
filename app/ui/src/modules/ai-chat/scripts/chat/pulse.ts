// The chat's clock (Pulse): how long this chat stays fast. A cloud model with
// a prompt cache (Anthropic: 5 min, or 1 h with PI_CACHE_RETENTION=long) is
// fast while its cache lives; any other model while its Pi is awake: vesper
// stops a quiet Pi (pi::IDLE_MS) and the next message wakes a new one.
// The pulse itself comes from the lane (`pulse` over the chat socket), which
// answers without waking Pi.

export interface Pulse {
  alive: boolean;
  generation: number;
  born_at: number;
  loaded_at: number;
  busy: boolean;
  sleep_at: number;
  idle_ms: number;
  extension_changed_at: number;
  cache_retention: 'short' | 'long';
}

export interface Clock {
  kind: 'cache' | 'pi';
  /** ms until the chat goes cold; 0 = cold. */
  left: number;
  /** The whole lifetime, for the ring. */
  span: number;
  /** vesper's extension changed after this Pi loaded it (it reads it only at start or reload). */
  stale: boolean;
}

/** `lastWrite`: when the cache was last written or refreshed (0 = never). */
export function clockOf(pulse: Pulse, model: any, lastWrite: number, now: number): Clock {
  const stale = pulse.alive && pulse.extension_changed_at > pulse.loaded_at;
  const ttl: number | undefined = model?.promptCache?.[pulse.cache_retention];
  if (ttl) {
    const span = ttl * 1000;
    return { kind: 'cache', span, stale, left: pulse.busy ? span : lastWrite ? Math.max(0, lastWrite + span - now) : 0 };
  }
  const span = pulse.idle_ms;
  return { kind: 'pi', span, stale, left: !pulse.alive ? 0 : pulse.busy ? span : Math.max(0, pulse.sleep_at - now) };
}

/** Extra price ($) of sending to a cold cache: the context is written again instead of read. */
export function coldCost(model: any, retention: Pulse['cache_retention'], tokens: number): number | null {
  const c = model?.cost;
  // Anthropic prices a 1 h cache write at twice the input; `cacheWrite` is the 5 min one.
  const write = retention === 'long' ? c?.input * 2 : c?.cacheWrite;
  if (!write || typeof c?.cacheRead !== 'number' || !tokens) return null;
  return (tokens * (write - c.cacheRead)) / 1e6;
}

/** "12m", "45s", or null when cold. */
export function leftLabel(ms: number): string | null {
  if (ms <= 0) return null;
  return ms < 60_000 ? `${Math.ceil(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m`;
}

/** llama.cpp's slot, as Pi reads it (control `provider`). */
export interface Slot { busy: boolean; prompt: number; read: number; cache: number; decoded: number }

/** What llama.cpp does while this chat waits for its first token: reading a
 *  prompt (most likely this one), or writing another chat's answer first. */
export function slotWait(slot?: Slot | null): { kind: 'reading'; pct: number } | { kind: 'queued' } | null {
  if (!slot?.busy) return null;
  if (slot.decoded > 0) return { kind: 'queued' };
  return slot.prompt ? { kind: 'reading', pct: Math.min(99, Math.floor((100 * slot.read) / slot.prompt)) } : null;
}

/** Seconds left to read the prompt at the pace between two samples of the same
 *  prompt, or null when there is no pace yet. */
export function readEta(before: Slot | null | undefined, after: Slot, ms: number): number | null {
  if (!before?.busy || !after.busy || before.prompt !== after.prompt || ms <= 0) return null;
  const pace = (after.read - before.read) / ms;
  return pace > 0 ? Math.ceil((after.prompt - after.read) / pace / 1000) : null;
}

/** How much of the prompt llama.cpp took from its cache (the unchanged prefix), 0-100. */
export const cachedPct = (slot: Slot) => (slot.prompt ? Math.round((100 * slot.cache) / slot.prompt) : 0);

type Usage = { input?: number; cacheRead?: number; cacheWrite?: number };

/** Each request's share of its prompt read from the cache (0-100), oldest first. */
export function cacheTrail(messages: { role: string; usage?: Usage }[]): number[] {
  return messages.flatMap(m => {
    if (m.role !== 'assistant' || !m.usage) return [];
    const { input = 0, cacheRead = 0, cacheWrite = 0 } = m.usage;
    const prompt = input + cacheRead + cacheWrite;
    return prompt ? [Math.round((100 * cacheRead) / prompt)] : [];
  });
}

/** The last request whose cache fell from a warm prefix (50%+) to under 20%:
 *  something before the new message changed (a note in the wrong place, the
 *  system prompt, the tools), or the cache expired. -1 when none. */
export function cacheBreak(trail: number[]): number {
  for (let i = trail.length - 1; i > 0; i--) if (trail[i - 1] >= 50 && trail[i] < 20) return i;
  return -1;
}

/** For each request of cacheTrail, what of the prompt's prefix changed since the one before
 *  (pi-extension/prefix-watch.ts marks it as hidden 'prefix' messages). */
export function cacheCauses(messages: { role: string; usage?: Usage; changed?: string[] }[]): string[][] {
  const out: string[][] = [];
  let pending: string[] = [];
  for (const m of messages) {
    if (m.role === 'prefix') { pending = [...new Set([...pending, ...(m.changed ?? [])])]; continue; }
    if (m.role !== 'assistant' || !m.usage) continue;
    const { input = 0, cacheRead = 0, cacheWrite = 0 } = m.usage;
    if (!(input + cacheRead + cacheWrite)) continue;
    out.push(pending);
    pending = [];
  }
  return out;
}

/** The i18n key naming why a warm cache went cold. */
export function causeKey(changed: string[]): string {
  const system = changed.includes('system'), tools = changed.includes('tools');
  return system && tools ? 'both' : system ? 'system' : tools ? 'tools' : 'elsewhere';
}

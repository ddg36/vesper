// Which part of the prompt's prefix changed between two requests: the system
// prompt, or the tools. A change empties a provider's prompt cache from that
// point on, so it is kept in the session (only when it happens) and the chat's
// clock names it when a warm cache goes cold (ui scripts/chat/pulse.ts).
import { createHash } from 'node:crypto';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export const PREFIX_KEY = 'vesper-prefix';
export interface Prefix { system: string; tools: string }

const hash = (value: unknown) => createHash('sha1').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 12);

/** The request's prefix, hashed: Anthropic keeps the system prompt apart, OpenAI-style APIs as first messages. */
export function prefixOf(payload: any): Prefix {
  const system = payload?.system
    ?? (Array.isArray(payload?.messages) ? payload.messages.filter((m: any) => m?.role === 'system' || m?.role === 'developer').map((m: any) => m.content) : null);
  return { system: hash(system), tools: hash(payload?.tools ?? null) };
}

export function prefixChanges(last: Prefix | null, next: Prefix): (keyof Prefix)[] {
  return last ? (['system', 'tools'] as const).filter(k => last[k] !== next[k]) : [];
}

export function installPrefixWatch(pi: ExtensionAPI) {
  let last: Prefix | null = null;
  pi.on('before_provider_request', async (event: any, ctx: any) => {
    // A new Pi process picks up where the session's last mark left off.
    last ??= [...(ctx.sessionManager?.getBranch?.() ?? [])].reverse().find((e: any) => e.type === 'custom' && e.customType === PREFIX_KEY)?.data ?? null;
    const next = prefixOf(event.payload);
    const changed = prefixChanges(last, next);
    if (!last || changed.length) pi.appendEntry(PREFIX_KEY, { ...next, changed });
    last = next;
    return undefined;
  });
}

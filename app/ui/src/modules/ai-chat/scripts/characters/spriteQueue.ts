// Expressions waiting for an idle machine (the night queue): a character's set queued from its
// Sprites tab is drawn when vesper is in the background or untouched for a while, the machine is
// not strained (a game, a build), its GPU is quiet and no Pi is working. Kept on this device: the
// open app draws them; a set cut short goes on from what it lacks next time.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { strained, type Status } from '../../../footer/scripts/status';
import type { CardData } from './card.ts';
import { drawExpressions } from './drawExpressions.ts';
import type { Rec } from './useLibrary.ts';

const KEY = 'vesper.sprites.queue';
const EVERY_MS = 120_000;
const UNTOUCHED_MS = 10 * 60_000;
/** GPU use (percent) past which the machine is someone else's now (a game). */
const GPU_BUSY = 30;

export interface Queued { id: string; name: string; variations: number; outfit?: string; at: number }
const sameAs = (a: Queued, b: { id: string; outfit?: string }) => a.id === b.id && (a.outfit ?? '') === (b.outfit ?? '');
export function queued(): Queued[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') ?? []; } catch { return []; } }
const keep = (list: Queued[]) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* private window: not kept */ } readers.forEach(r => r(list)); };
const readers = new Set<(q: Queued[]) => void>();
export const enqueue = (q: Queued) => keep([...queued().filter(x => !sameAs(x, q)), q]);
export const dequeue = (q: { id: string; outfit?: string }) => keep(queued().filter(x => !sameAs(x, q)));

/** Whether the machine is free for a long job: not strained, the GPU quiet, no Pi working. */
export const machineFree = (s: Status | null) => Boolean(s) && !strained(s) && s!.pi.busy === 0 && s!.machine.gpus.every(g => (g.usage ?? 0) < GPU_BUSY);

/** The queue as it is (it changes as it is drawn). */
export function useQueued(): Queued[] {
  const [list, setList] = useState(queued);
  useEffect(() => { readers.add(setList); return () => { readers.delete(setList); }; }, []);
  return list;
}

/** Draws the queue when the person is away and the machine is free: mounted once, in the chat's tab. */
export function useSpriteQueue() {
  useEffect(() => {
    let running = false;
    let touched = Date.now();
    const touch = () => { touched = Date.now(); };
    for (const e of ['pointerdown', 'keydown'] as const) window.addEventListener(e, touch, { passive: true });
    const timer = setInterval(async () => {
      const next = queued()[0];
      if (running || !next || !(document.hidden || Date.now() - touched > UNTOUCHED_MS)) return;
      // Asked now, not the footer's last reading (it stops while the page is hidden).
      if (!machineFree(await api<Status>('/footer/status').catch(() => null))) return;
      if (!(await api<{ reachable: boolean }>('/comfyui/status').then(s => s.reachable, () => false))) return;
      running = true;
      try {
        const rec = await api<Rec<CardData>>(`/ai-chat/characters/${next.id}`);
        const save = (data: Record<string, unknown>) => api(`/ai-chat/characters/${next.id}`, { data }, 'PATCH');
        // A set cut short over a new body goes on over it (its neutral), not a third one.
        const base = next.outfit ? rec.data.outfits?.[next.outfit]?.cover : rec.avatar ?? rec.data.expressions?.neutral;
        const settings = (rec.data as any).sprite_settings ?? {};
        await drawExpressions(rec, {
          variations: next.variations,
          fresh: !base,
          outfit: next.outfit,
          base,
          setPrompt: String(settings.set_prompt ?? ''),
          applySetPromptTo: (settings.apply_set_prompt_to as any) || 'base',
          negative: String(settings.negative_prompt ?? ''),
        }, save, () => {});
        dequeue(next);
      } catch { /* left queued: tried again next time, from what it lacks */ } finally { running = false; }
    }, EVERY_MS);
    return () => {
      clearInterval(timer);
      for (const e of ['pointerdown', 'keydown'] as const) window.removeEventListener(e, touch);
    };
  }, []);
}

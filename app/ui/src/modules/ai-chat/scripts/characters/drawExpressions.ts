// A character's expressions drawn over one body (crate images.rs edit: Qwen Image Edit): its
// looks written first when it has none (an adult's when they read young), a new body or a given
// base (its portrait, an outfit's, a gallery picture), each emotion × variation an edit of it,
// kept one by one. The Sprites tab draws with it, and the queue that draws while the machine is idle.
import { api } from '../../../../api';
import type { CardData } from './card.ts';
import { generate } from './comfy.ts';
import { composeExpressionPrompt, expressionJobs, styled, type ExpressionJob } from './expressions.ts';
import { uploadPicture, type Rec } from './useLibrary.ts';

export interface ExpressionsAsk {
  variations: number;
  /** A new body drawn from the looks first (all of them again), not over `base`. */
  fresh: boolean;
  /** Replace the current set over the same base, instead of only filling what is missing. */
  replace?: boolean;
  outfit?: string;
  base?: string | null;
  /** Pictures kept already (a preview): the rest is drawn after them. */
  kept?: Record<string, string>;
  /** General prompt inherited by the set (base, expressions, or both). */
  setPrompt?: string;
  applySetPromptTo?: 'base' | 'expressions' | 'both';
  /** Extra negative prompt for the image editor. */
  negative?: string;
}
export type Step = { done: number; total: number; step?: 'looks'; current?: string } | null;
type Save = (data: Record<string, unknown>) => Promise<unknown>;

/** Whether the matte can run (ComfyUI engine) and whether the person asked for it always. */
export const spriteMatteState = async () => {
  const img = (await api<any>('/ai-chat/roleplay')).images ?? {};
  const can = img.engine === 'comfyui' || img.engine === 'workflow';
  return { can, want: Boolean(img.transparent_sprites) && can };
};

/** True when this person's sprite settings ask ComfyUI to matte new sprites as they are made. */
export const spritesTransparent = async () => (await spriteMatteState()).want;

/** One expression: the base edited by Qwen into it (not kept in the gallery: the sheet keeps it).
 *  With `transparent`, the backend runs the matte before saving, so the sprite is RGBA in one job. */
export interface EditResult { file: string; prompt: string; seed: number; negative?: string }

/** One expression, with the prompt Vesper will actually send back for metadata / "view prompt". */
export const editOneDetailed = (rec: Rec<CardData>, job: ExpressionJob, base: string, transparent = false, setPrompt = '', customPrompt = '', negative = ''): Promise<EditResult> => {
  const prompt = composeExpressionPrompt({ name: rec.name, face: job.face, body: job.body, setPrompt, customPrompt });
  return api<EditResult>('/ai-chat/images/edit', { character: rec.id, prompt, from: base, seed: job.seed, keep: false, transparent, negative: negative || undefined });
};

export const editOne = (rec: Rec<CardData>, job: ExpressionJob, base: string, transparent = false, setPrompt = '', customPrompt = '', negative = '') =>
  editOneDetailed(rec, job, base, transparent, setPrompt, customPrompt, negative).then(r => r.file);

/** Its looks as picture keywords: its own, a SillyTavern card's, else written (and kept) now. */
export async function looksOf(rec: Rec<CardData>, save: Save, onStep: (s: Step) => void): Promise<string> {
  const kept = (rec.data as any).image_prompt ?? {};
  const own = String(kept.positive ?? '').trim() || String((rec.data as any).extensions?.sd_character_prompt?.positive ?? '').trim();
  if (own) return own;
  // A step of its own, seen: the local model may be busy with a chat for a while.
  onStep({ done: 0, total: 0, step: 'looks' });
  const write = (adult: boolean) => api<{ looks: string; ambiguous?: boolean }>('/ai-chat/images/looks', { character: rec.id, adult });
  // Looks that read as young are written again as an adult's before many pictures are drawn from them.
  const looks = await write(false).then(r => (r.ambiguous ? write(true) : r)).then(r => r.looks).finally(() => onStep(null));
  await save({ image_prompt: { ...kept, positive: looks } });
  return looks;
}

export async function drawExpressions(rec: Rec<CardData>, ask: ExpressionsAsk, save: Save, onStep: (s: Step) => void, shouldStop: () => boolean = () => false): Promise<void> {
  const stopped = () => { if (shouldStop()) throw new Error('images.cancelled'); };
  const expressions = rec.data.expressions ?? {};
  const fresh = ask.fresh && !ask.outfit;
  stopped();
  const img = (await api<any>('/ai-chat/roleplay')).images ?? {};
  // The matte is a ComfyUI workflow: only ask for it when the picture engine is ComfyUI/workflow.
  const transparent = Boolean(img.transparent_sprites) && (img.engine === 'comfyui' || img.engine === 'workflow');
  const removeBg = (file: string) => transparent
    ? api<{ file: string }>('/ai-chat/images/remove-background', { file, character: rec.id, keep: false }).then(r => r.file)
    : Promise.resolve(file);
  const looks = await looksOf(rec, save, onStep);
  stopped();
  const seed = Math.floor(Math.random() * 1_000_000_000);
  if (ask.kept && Object.keys(ask.kept).length) await save({ expressions: ask.kept });
  const all = fresh || Boolean(ask.replace);
  const jobs = expressionJobs({ ...expressions, ...(ask.kept ?? {}) }, ask.variations, all, seed, ask.outfit).filter(j => !(fresh && j.key === 'neutral'));
  const first = fresh ? 1 : 0;
  onStep({ done: 0, total: jobs.length + first });
  // Qwen edits an opaque body: a transparent base can confuse the image editor. The saved neutral
  // sprite is transparent when the setting is on, but the base used for the rest of the set stays as drawn.
  let editBase = ask.base ?? rec.avatar ?? null;
  if (fresh) {
    stopped();
    // Variations past the new count were drawn over the old body: away (an outfit's set is its own).
    const stale = Object.keys(expressions).filter(k => !k.includes('@') && Number(k.split('#')[1] ?? 1) > ask.variations);
    if (stale.length) await save({ expressions: Object.fromEntries(stale.map(k => [k, null])) });
    const freshWords = `${looks}, upper body, neutral expression, looking at viewer, solid white color background, varying poses`;
    const freshSet = ask.applySetPromptTo === 'expressions' ? '' : (ask.setPrompt ?? '');
    const opaque = await uploadPicture(await generate(styled(String(img.prefix ?? ''), freshSet ? `${freshWords}. ${freshSet}` : freshWords), { seed: seed + 1, negative: [img.negative, ask.negative ?? '', 'scenery', 'complex background', 'landscape'].filter(Boolean).join(', ') }));
    stopped();
    editBase = opaque;
    await save({ expressions: { neutral: await removeBg(opaque) } });
  }
  if (!editBase) throw new Error('images.no_portrait');
  const setPromptForExpressions = ask.applySetPromptTo === 'base' ? '' : (ask.setPrompt ?? '');
  for (const [i, job] of jobs.entries()) {
    stopped();
    onStep({ done: i + first, total: jobs.length + first, current: job.key });
    // The matte is part of the edit job now: one ComfyUI round trip, no separate remove-background.
    const made = await editOneDetailed(rec, job, editBase, transparent, setPromptForExpressions, '', ask.negative ?? '');
    stopped();
    await save({
      expressions: { [job.key]: made.file },
      sprite_meta: { [job.key]: { mode: 'expression_edit', base: editBase, prompt: made.prompt, set_prompt: setPromptForExpressions, negative_prompt: ask.negative ?? '', seed: made.seed, transparent, outfit: ask.outfit, created_at: Date.now() } },
    });
  }
  onStep(null);
}

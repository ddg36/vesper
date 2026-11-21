// The picture routes (crate characters/images.rs): a mode's prompt, a drawing, a caption;
// and the local models they use (crate characters/emotion.rs): each one's state, the one picked.
import { api } from '../../../../api';
import type { Drawn, Mode, Prompt } from './imagine.ts';

export const promptFor = (body: { mode: Mode; character?: string | null; persona?: string | null; lines?: string; subject?: string; mood?: string; user?: string; chat?: string }) =>
  api<Prompt>('/ai-chat/images/prompt', body);

/** A drawing; with a character, it goes in its gallery and album (the chat, the mode, how it felt).
 *  `kind`: whose workflow and checkpoint draw it when not its mode's ("auto"); `model`/`steps`: a try. */
export const draw = (p: { prompt: string; negative: string; width: number; height: number; seed?: number; character?: string | null; persona?: string | null; chat?: string; mode?: string; mood?: string; kind?: string; model?: string; steps?: number; transparent?: boolean }) =>
  api<Drawn>('/ai-chat/images/generate', p);

export const caption = (body: { file?: string; data?: string; question?: string }) => api<{ caption: string }>('/ai-chat/images/caption', body).then(r => r.caption);

/** Stop the picture ComfyUI is working on for this person (and the Vesper job waiting on it). */
export const cancelGeneration = (promptId?: string | null) =>
  api<{ cancelled: boolean }>('/ai-chat/images/cancel', promptId ? { prompt_id: promptId } : {});

/** One picture through the local matte: a new transparent PNG, without redrawing the subject. */
export const removeBackground = (file: string, character?: string | null, keep = false) =>
  api<{ file: string }>('/ai-chat/images/remove-background', { file, character: character ?? null, keep });

/** One character picture changed by the image editor. `prompt` is the custom instruction; `change`,
 *  when present, is appended as a note. */
export const editImage = (body: { character: string; prompt?: string; change?: string; from?: string; seed?: number; keep?: boolean; chat?: string; transparent?: boolean; negative?: string }) =>
  api<{ file: string; seed: number; prompt: string; negative?: string }>('/ai-chat/images/edit', body);

export interface LocalModel { base: string; id: string; up: boolean; vision: boolean | null; picked: boolean; last: boolean }
export const localModels = () => api<{ models: LocalModel[] }>('/ai-chat/local-models').then(r => r.models);
export const pickLocalModel = (id: string) => api<{ models: LocalModel[] }>('/ai-chat/local-models', { id }, 'PUT').then(r => r.models);

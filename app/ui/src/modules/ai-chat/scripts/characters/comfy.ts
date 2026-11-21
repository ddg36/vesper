// Pictures made by the person's ComfyUI (through vesper's Atelier route): a
// character's missing expressions, drawn from its portrait (image to image),
// and a scene for a place (text to image). One at a time, waited for.
import { api } from '../../../../api';
import { cancelGeneration } from './images.ts';

export const comfyUp = () => api<{ reachable: boolean }>('/comfyui/status').then(s => s.reachable, () => false);

/** The ComfyUI prompt this tab is waiting on, and whether the person asked to stop it. */
let active: { id: string; cancelled: boolean } | null = null;

/** Stop the current Atelier/ComfyUI job: the local poller gives up and Vesper asks ComfyUI to interrupt. */
export const stopComfy = () => {
  if (active) active.cancelled = true;
  return cancelGeneration(active?.id ?? null);
};

const dataUrl = (blob: Blob) => new Promise<string>((ok, fail) => {
  const reader = new FileReader();
  reader.onload = () => ok(String(reader.result));
  reader.onerror = () => fail(reader.error);
  reader.readAsDataURL(blob);
});

/** The first picture a finished ComfyUI job made (its history, as Atelier reads it). */
function picture(history: any, id: string): string | null {
  const direct: string[] = history?.images ?? [];
  if (direct.length) return direct[0].startsWith('http') || direct[0].startsWith('/') ? direct[0] : `/api/comfyui/view?filename=${encodeURIComponent(direct[0])}`;
  const outputs = history?.[id]?.outputs ?? history?.outputs;
  for (const node of Object.values<any>(outputs ?? {})) {
    const im = node?.images?.[0];
    if (im?.filename) return `/api/comfyui/view?filename=${encodeURIComponent(im.filename)}&subfolder=${encodeURIComponent(im.subfolder || '')}&type=${encodeURIComponent(im.type || 'output')}`;
  }
  return null;
}

/** A picture from a prompt (and a base picture to change, if given). */
export async function generate(prompt: string, opts: { base?: Blob; denoise?: number; width?: number; height?: number; seed?: number; negative?: string } = {}): Promise<Blob> {
  const body = {
    mode: opts.base ? 'i2i' : 't2i',
    global_prompt: prompt,
    negative_prompt: [opts.negative, 'lowres, blurry, extra limbs, text, watermark, deformed'].filter(Boolean).join(', '),
    seed: opts.seed,
    base_image: opts.base ? await dataUrl(opts.base) : undefined,
    denoise: opts.denoise ?? (opts.base ? 0.55 : 1),
    width: opts.width ?? 832,
    height: opts.height ?? 1216,
    zones: [],
  };
  const job = await api<{ comfy_prompt_id: string }>('/comfyui/atelier/generate', body);
  if (!job.comfy_prompt_id) throw new Error('comfy.not_queued');
  active = { id: job.comfy_prompt_id, cancelled: false };
  try {
    // ponytail: polls every 2 s for up to 6 min; a websocket to ComfyUI if this ever feels slow.
    for (let i = 0; i < 180; i++) {
      if (active?.cancelled) throw new Error('images.cancelled');
      await new Promise(r => setTimeout(r, 2000));
      if (active?.cancelled) throw new Error('images.cancelled');
      const src = picture(await api<any>(`/comfyui/history/${job.comfy_prompt_id}`).catch(() => null), job.comfy_prompt_id);
      if (src) return (await fetch(src)).blob();
    }
    throw new Error('comfy.timeout');
  } finally {
    active = null;
  }
}

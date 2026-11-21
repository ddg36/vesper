// Atelier T2I LoRA topology derived from the connected MODEL/CLIP branches of
// "[lora]illustrios-pony-anima_FINAL_V5_SFW_SOLO.json" on ComfyUI.
// Use built-in LoRA nodes: Manager's custom loader depends on an open ComfyUI
// canvas and cannot be queued reliably as a standalone Vesper prompt.
import { parseManagerLoraCode, type ActiveLora } from './lora-syntax.ts';

type Inputs = Record<string, unknown>;
type Node = { class_type: string; inputs: Inputs };
type Graph = Record<string, Node>;

export function isAnimaDiffusionModel(model: string): boolean {
  return /anima|exanime/i.test(model);
}

export function prepareT2ILoras(
  prompt: string,
  selected: readonly ActiveLora[],
  installed: readonly string[],
  loraPrompts: Readonly<Record<string, string>>,
) {
  const codes = [...prompt.matchAll(/<lora:[^>]*>/gi)].map(match => match[0]);
  // Previously selected paths remain usable if ComfyUI's catalogue is
  // temporarily unreachable; ambiguous new names still require a lookup.
  const known = [...new Set([...installed, ...selected.map(item => item.name)])];
  const missing = codes.filter(code => parseManagerLoraCode(code, known).length === 0);
  if (missing.length) {
    return { prompt: '', loras: [...selected], missing };
  }
  const imported = parseManagerLoraCode(codes.join(' '), known);
  const loras = selected.map(item => ({ ...item }));
  for (const item of imported) {
    const index = loras.findIndex(existing => existing.name === item.name);
    if (index >= 0) loras[index] = item;
    else loras.push(item);
  }
  const clean = prompt.replace(/<lora:[^>]*>/gi, '').replace(/,\s*,/g, ',')
    .replace(/^\s*,\s*|\s*,\s*$/g, '').trim();
  const words = new Set(clean.split(',').map(word => word.trim().toLowerCase()).filter(Boolean));
  const triggers: string[] = [];
  for (const item of loras) {
    for (const raw of (loraPrompts[item.name] || '').split(',')) {
      const word = raw.trim();
      if (word && !words.has(word.toLowerCase())) {
        words.add(word.toLowerCase());
        triggers.push(word);
      }
    }
  }
  return { prompt: [clean, triggers.join(', ')].filter(Boolean).join(', '), loras, missing: [] as string[] };
}

export function buildAtelierT2ILoraWorkflow(options: {
  model: string;
  prompt: string;
  negative: string;
  width: number;
  height: number;
  cfg: number;
  steps: number;
  loras: readonly ActiveLora[];
  seed?: number;
}): string {
  const { model, prompt, negative, width, height, cfg, steps, loras } = options;
  const anima = isAnimaDiffusionModel(model);
  const nodes: Graph = {};
  let modelRef: [string, number] = ['1', 0];
  let clipRef: [string, number] = ['1', 1];

  if (anima) {
    // This was a disconnected alternative branch in the original workflow.
    // ANIMA diffusion files are not SDXL checkpoints.
    nodes['1'] = { class_type: 'UNETLoader',
      inputs: { unet_name: model, weight_dtype: 'default' } };
    nodes['10'] = { class_type: 'CLIPLoader',
      inputs: { clip_name: 'waiANIMA_v10Base10_txt.safetensors',
        type: 'stable_diffusion', device: 'default' } };
    nodes['11'] = { class_type: 'VAELoaderKJ',
      inputs: { vae_name: 'anima/qwenImage_qwenImageVAE.safetensors',
        device: 'main_device', weight_dtype: 'bf16' } };
    clipRef = ['10', 0];
  } else {
    // The original graph uses CheckpointLoaderKJ; ComfyUI history verifies
    // CheckpointLoaderSimple has the same MODEL/CLIP/VAE outputs and works
    // with stacked LoRAs, without machine-specific attention patches.
    nodes['1'] = { class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: model } };
  }

  loras.forEach((lora, index) => {
    const id = String(50 + index);
    nodes[id] = { class_type: 'LoraLoader', inputs: {
      model: modelRef, clip: clipRef,
      lora_name: lora.name,
      strength_model: lora.strength,
      strength_clip: lora.clipStrength ?? lora.strength,
    } };
    modelRef = [id, 0];
    clipRef = [id, 1];
  });

  // Keep node 2 as positive conditioning in both families: older Vesper
  // backends may update node 2's text in a backend_workflow override.
  const positiveId = '2';
  const negativeId = '3';
  const latentId = '4';
  const samplerId = '5';
  const decodeId = '6';
  const saveId = '7';
  nodes[positiveId] = { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: clipRef } };
  nodes[negativeId] = { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: clipRef } };
  nodes[latentId] = { class_type: 'EmptyLatentImage',
    inputs: { width, height, batch_size: 1 } };
  nodes[samplerId] = { class_type: 'KSampler', inputs: {
    seed: options.seed ?? Math.floor(Math.random() * Number.MAX_SAFE_INTEGER),
    steps, cfg, sampler_name: 'dpmpp_2m', scheduler: 'normal', denoise: 1,
    model: modelRef, positive: [positiveId, 0],
    negative: [negativeId, 0], latent_image: [latentId, 0],
  } };
  nodes[decodeId] = anima
    ? { class_type: 'VAEDecodeTiled', inputs: {
      samples: [samplerId, 0], vae: ['11', 0],
      tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8,
    } }
    : { class_type: 'VAEDecode', inputs: {
      samples: [samplerId, 0], vae: ['1', 2],
    } };
  nodes[saveId] = { class_type: 'SaveImage', inputs: {
    images: [decodeId, 0], filename_prefix: 'vesper_atelier_t2i',
  } };
  return JSON.stringify(nodes);
}

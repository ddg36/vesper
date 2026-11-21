import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildAtelierT2ILoraWorkflow, isAnimaDiffusionModel, prepareT2ILoras } from './t2i-lora-workflow.ts';

const installed = [
  'Illustrious/character/PanDBGT.safetensors',
  'Illustrious/concept/Ohogao_illustrious_v1.safetensors',
  'Pony/character/VidelPonyv2.safetensors',
];

type Graph = Record<string, { class_type: string; inputs: Record<string, any> }>;
const graph = (model: string, loras: {name: string; strength: number; clipStrength?: number}[]): Graph =>
  JSON.parse(buildAtelierT2ILoraWorkflow({
    model, prompt: '1girl', negative: 'blurry', width: 896, height: 1280,
    cfg: 5.2, steps: 28, seed: 12345, loras,
  }));

test('matches the connected MODEL/CLIP LoRA chain of the installed Pony/Illustrious reference', () => {
  const g = graph('Illustrious/waiIllustriousSDXL_v170.safetensors', [
    {name: installed[0], strength: 0.8, clipStrength: 1},
    {name: installed[1], strength: 0.6, clipStrength: 0.4},
  ]);
  assert.equal(g['1'].class_type, 'CheckpointLoaderSimple');
  assert.deepEqual(g['50'].inputs.model, ['1', 0]);
  assert.deepEqual(g['50'].inputs.clip, ['1', 1]);
  assert.deepEqual(g['51'].inputs.model, ['50', 0]);
  assert.deepEqual(g['51'].inputs.clip, ['50', 1]);
  assert.equal(g['50'].inputs.strength_model, 0.8);
  assert.equal(g['50'].inputs.strength_clip, 1);
  assert.equal(g['51'].inputs.strength_clip, 0.4);
  assert.deepEqual(g['2'].inputs.clip, ['51', 1]);
  assert.deepEqual(g['3'].inputs.clip, ['51', 1]);
  assert.deepEqual(g['5'].inputs.model, ['51', 0]);
  assert.deepEqual(g['5'].inputs.positive, ['2', 0]);
  assert.deepEqual(g['5'].inputs.negative, ['3', 0]);
  assert.deepEqual(g['5'].inputs.latent_image, ['4', 0]);
  assert.deepEqual(g['6'].inputs.vae, ['1', 2]);
  assert.equal(g['5'].inputs.seed, 12345);
});

test('Anima diffusion follows the disconnected UNET + CLIP + VAE reference branch, not a checkpoint loader', () => {
  assert.equal(isAnimaDiffusionModel('novaExanimeAM_v2029B.safetensors'), true);
  const g = graph('novaExanimeAM_v2029B.safetensors', [
    { name: installed[2], strength: 0.7, clipStrength: 1 },
  ]);
  assert.equal(g['1'].class_type, 'UNETLoader');
  assert.equal(g['10'].class_type, 'CLIPLoader');
  assert.equal(g['11'].class_type, 'VAELoaderKJ');
  assert.equal(g['2'].class_type, 'CLIPTextEncode');
  assert.deepEqual(g['50'].inputs.model, ['1', 0]);
  assert.deepEqual(g['50'].inputs.clip, ['10', 0]);
  assert.deepEqual(g['2'].inputs.clip, ['50', 1]);
  assert.deepEqual(g['3'].inputs.clip, ['50', 1]);
  assert.deepEqual(g['5'].inputs.model, ['50', 0]);
  assert.deepEqual(g['5'].inputs.positive, ['2', 0]);
  assert.deepEqual(g['5'].inputs.negative, ['3', 0]);
  assert.deepEqual(g['6'].inputs.vae, ['11', 0]);
  assert.equal(g['6'].class_type, 'VAEDecodeTiled');
});

test('Manager <lora:...> prompt tags activate actual nodes and are stripped from CLIP text', () => {
  const p = prepareT2ILoras('1girl, <lora:PanDBGT:0.8:1.25>, dramatic lighting',
    [], installed, { [installed[0]]: 'beautiful eyes, dramatic lighting' });
  assert.deepEqual(p.missing, []);
  assert.deepEqual(p.loras, [{ name: installed[0], strength: 0.8, clipStrength: 1.25 }]);
  assert.equal(p.prompt, '1girl, dramatic lighting, beautiful eyes');
});

test('inline LoRA model/CLIP strengths override a selected entry without duplicating it', () => {
  const p = prepareT2ILoras('person, <lora:PanDBGT:1.1:0.5>', [
    { name: installed[0], strength: 0.3 },
  ], installed, {});
  assert.deepEqual(p.loras, [{ name: installed[0], strength: 1.1, clipStrength: 0.5 }]);
  assert.equal(p.prompt, 'person');
});

test('ambiguous or missing LoRA syntax is blocked rather than silently omitted', () => {
  const list = [...installed, 'Pony/character/PanDBGT.safetensors'];
  const p = prepareT2ILoras('1girl <lora:PanDBGT:0.8>', [], list, {});
  assert.equal(p.missing.length, 1);
  assert.equal(p.loras.length, 0);
  assert.equal(p.prompt, '');
});

test('all generated sampler/CLIP inputs resolve to a valid graph node', () => {
  for(const model of ['Pony/blendermix_v20.safetensors','novaExanimeAM_v2029B.safetensors']) {
    const g = graph(model, [{name: installed[0],strength: 0.8}]);
    for(const node of Object.values(g)) {
      for(const v of Object.values(node.inputs)) {
        if(Array.isArray(v) && v.length===2 && typeof v[0]==='string' && typeof v[1]==='number') {
          assert.ok(g[v[0]], model+' missing link '+v[0]);
        }
      }
    }
  }
});

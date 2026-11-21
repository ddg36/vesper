import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseManagerLoraCode } from './lora-syntax.ts';

const installed = [
  'Illustrious/character/PanDBGT.safetensors',
  'Pony/character/PanDBGT.safetensors',
  'Pony/concept/UniquePose.safetensors',
  'Illustrious/character/Sayaka.safetensors',
];

test('imports one exact LoRA from Manager syntax without inventing a path', () => {
  assert.deepEqual(parseManagerLoraCode('<lora:Illustrious/character/PanDBGT.safetensors:0.8>', installed),
    [{ name: installed[0], strength: 0.8, clipStrength: 1 }]);
});

test('rejects ambiguous basename while accepting unique filenames', () => {
  assert.deepEqual(parseManagerLoraCode('<lora:PanDBGT:1>', installed), []);
  assert.deepEqual(parseManagerLoraCode('<lora:UniquePose:0.6>', installed),
    [{ name: installed[2], strength: 0.6, clipStrength: 1 }]);
});

test('accepts dual-strength and copied trigger words; clamps model strength', () => {
  assert.deepEqual(parseManagerLoraCode('<lora:Pony/concept/UniquePose:1.7:0.6>, pose, outdoors', installed),
    [{ name: installed[2], strength: 1.7, clipStrength: 0.6 }]);
  assert.deepEqual(parseManagerLoraCode('<lora:Illustrious/character/Sayaka:5>', installed),
    [{ name: installed[3], strength: 2, clipStrength: 1 }]);
});

test('deduplicates and rejects invalid or uninstalled models', () => {
  assert.deepEqual(parseManagerLoraCode(
    '<lora:Pony/concept/UniquePose:0.7> <lora:Pony/concept/UniquePose:1> <lora:missing:1> <lora:foo:nope>',
    installed), [{ name: installed[2], strength: 0.7, clipStrength: 1 }]);
});

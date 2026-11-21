import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { imagesFromComfyHistory } from './comfyui-history.ts';

const history = {
  'second-job': {
    prompt: [2, 'second-job', { '3': { class_type: 'CLIPTextEncode', inputs: { text: 'second prompt' } } }],
    outputs: {
      '9': { images: [{ filename: 'second.png', subfolder: 'folder A', type: 'output' }] },
      '10': { images: [{ filename: 'preview.png', type: 'temp' }] },
    },
  },
  'first-job': {
    prompt: [1, 'first-job', { '2': { class_type: 'CLIPTextEncode', inputs: { text: 'first prompt' } } }],
    outputs: { '8': { images: [{ filename: 'first.png', type: 'output' }] } },
    status: { messages: [['execution_start', { timestamp: 12345 }]] },
  },
};

test('uses actual ComfyUI history order, prompt and file URL', () => {
  const items = imagesFromComfyHistory(history);
  assert.equal(items.length, 2);
  assert.equal(items[0].prompt, 'first prompt');
  assert.equal(items[0].at, 12345);
  assert.ok(items[0].url.includes('filename=first.png'));
  assert.equal(items[1].prompt, 'second prompt');
  assert.ok(items[1].url.includes('subfolder=folder+A'));
  assert.ok(!items.some(image => image.url.includes('preview.png')));
});

test('empty backend must show no legacy browser images', () => {
  assert.deepEqual(imagesFromComfyHistory({}), []);
  assert.deepEqual(imagesFromComfyHistory({
    'empty-job': { prompt: [1, 'empty-job', {}], outputs: {} },
  }), []);
});

test('ignores corrupt image descriptors and duplicate outputs', () => {
  const copy = { ...history['first-job'], outputs: {
    '4': { images: [{ filename: 'same.png', type: 'output' }] },
    '5': { images: [{ filename: 'same.png', type: 'output' }, { bogus: true }] },
  }};
  assert.equal(imagesFromComfyHistory({ job: copy }).length, 1);
});

test('rejects non-object backend responses rather than falsely clearing history', () => {
  assert.throws(() => imagesFromComfyHistory(null));
  assert.throws(() => imagesFromComfyHistory([]));
});

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { inspectWorkflowJson } from './workflow-import.ts';

const api = {
  '1': { class_type: 'UNETLoader', inputs: { unet_name: 'model.safetensors' } },
  '5': { class_type: 'KSampler', inputs: { model: ['1', 0] } },
};
const visual = {
  last_node_id: 7,
  nodes: [{ id: 3, type: 'UNETLoader' }, { id: 7, type: 'SaveImage' }],
  links: [],
};

test('recognizes API workflow graph and preserves types', () => {
  assert.deepEqual(inspectWorkflowJson(api), {
    format: 'api', nodeCount: 2, nodeTypes: ['UNETLoader', 'KSampler'],
  });
  assert.equal(inspectWorkflowJson(api)?.nodeCount, 2);
});

test('recognizes visual graph and wrapped API prompt', () => {
  assert.deepEqual(inspectWorkflowJson(visual), {
    format: 'visual', nodeCount: 2, nodeTypes: ['UNETLoader', 'SaveImage'],
  });
  assert.deepEqual(inspectWorkflowJson({ prompt: api }), inspectWorkflowJson(api));
  assert.deepEqual(inspectWorkflowJson({ workflow: visual }), inspectWorkflowJson(visual));
});

test('rejects unrelated JSON and malformed graphs', () => {
  for (const input of [null, [], {}, { name: 'hello' }, { nodes: [] },
    { nodes: [{ id: 1 }] }, { '1': { class_type: 'KSampler' } },
    { '1': { class_type: 'KSampler', inputs: {} }, extra: 123 }]) {
    assert.equal(inspectWorkflowJson(input), null);
  }
});

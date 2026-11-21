import assert from 'node:assert/strict';
import { catalogEntries, filteredEntries, modelSize, modelWeights, modelPrice, type ProviderFilter } from './providerFilters.ts';

const auth = [
  { id: 'openai-codex', name: 'OpenAI Codex', apiKey: false, oauth: true, stored: 'oauth' },
  { id: 'anthropic', name: 'Anthropic', apiKey: true, oauth: true, stored: null },
  { id: 'ollama', name: 'Ollama', apiKey: false, oauth: false, stored: null },
  { id: 'deepseek', name: 'DeepSeek API', apiKey: true, oauth: false, stored: null },
];
const models = [
  { provider: 'openai-codex', name: 'GPT', modelId: 'gpt-6-sol', inputCost: 0, outputCost: 0, local: false },
  { provider: 'ollama', name: 'Qwen 7B', modelId: 'qwen3-7b', inputCost: 0, outputCost: 0, local: true },
  { provider: 'ollama', name: 'DeepSeek 70B', modelId: 'deepseek-70b', inputCost: 0, outputCost: 0, local: true },
  { provider: 'deepseek', name: 'DeepSeek chat', modelId: 'deepseek-chat', inputCost: 0.2, outputCost: 0.9, local: false },
];
const entries = catalogEntries(auth, models);
const defaults: ProviderFilter = { search: '', letter: 'all', family: 'all', price: 'all', weights: 'all', size: 'all' };
const shown = (scope: 'local' | 'cloud' | 'subscription', filter: Partial<ProviderFilter> = {}) =>
  filteredEntries(entries, scope, { ...defaults, ...filter }).map(e => e.provider.id);

assert.deepEqual(shown('local'), ['ollama']);
assert.deepEqual(shown('cloud'), ['anthropic', 'deepseek']);
assert.deepEqual(shown('subscription'), ['anthropic', 'openai-codex']);
assert.deepEqual(shown('cloud', { letter: 'D' }), ['deepseek']);
assert.deepEqual(shown('cloud', { search: 'CLAUDE' }), []);
assert.deepEqual(shown('local', { family: 'Qwen', price: 'free', weights: 'open', size: 'small' }), ['ollama']);
assert.deepEqual(shown('local', { family: 'DeepSeek', size: 'large' }), ['ollama']);
assert.deepEqual(shown('local', { family: 'Qwen', size: 'large' }), []);
assert.deepEqual(shown('cloud', { price: 'free' }), []);
assert.equal(modelPrice({ provider: 'other', modelId: 'm', name: 'm' }), 'unknown');
assert.equal(modelPrice({ provider: 'colab-backup', modelId: 'Qwen3.8-27B', name: 'Colab GPU', inputCost: 0, outputCost: 0 }), 'unknown', 'GPU compute units are not free');
assert.equal(modelSize({ provider: 'other', modelId: 'unknown', name: 'unknown' }), 'unknown');
assert.equal(modelWeights({ provider: 'other', modelId: 'unknown', name: 'unknown' }), 'unknown');
assert.deepEqual(filteredEntries(entries, 'custom', defaults), []);
console.log('provider filters ok');

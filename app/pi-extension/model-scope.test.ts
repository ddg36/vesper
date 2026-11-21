// Run: node --experimental-strip-types pi-extension/model-scope.test.ts
// Compatibility contract for Pi releases where the model scope API changed.
import assert from 'node:assert/strict';
import { resolvePiModelScope, thinkingScopePatterns } from './model-scope.ts';

const models = [
  { provider: 'openai-codex', id: 'gpt-6.1', name: 'GPT 6.1', reasoning: true },
  { provider: 'openai-codex', id: 'gpt-5.5', name: 'GPT 5.5', reasoning: true },
  { provider: 'google', id: 'gemini-3', name: 'Gemini', reasoning: true },
];
const canonical = (model: any) => `${model.provider}/${model.id}`;
const recent = {
  async resolveModelScope(patterns: string[], registry: { getAvailable: () => Promise<any[]> }) {
    const entries = await registry.getAvailable();
    return patterns.flatMap(pattern => entries.filter(m =>
      pattern.replace(/:(high|medium|low|off)$/, '') === canonical(m)
      || (pattern === 'openai-codex/*' && m.provider === 'openai-codex')
    ).map(model => ({ model, thinkingLevel: pattern.endsWith(':high') ? 'high' : undefined })));
  },
};
const legacy = {
  resolveModelScopeFromModels(patterns: string[], available: any[]) {
    return { scopedModels: available.filter(m => patterns.includes(canonical(m))).map(model => ({ model })), diagnostics: [{ detail: 'legacy' }] };
  },
};

const oldResult = await resolvePiModelScope(['google/gemini-3'], models, legacy);
assert.deepEqual(oldResult.scopedModels.map(x => canonical(x.model)), ['google/gemini-3']);
assert.deepEqual(oldResult.diagnostics, [{ detail: 'legacy' }]);

const newResult = await resolvePiModelScope(['openai-codex/gpt-6.1:high'], models, recent);
assert.deepEqual(newResult.scopedModels.map(x => [canonical(x.model), x.thinkingLevel]), [['openai-codex/gpt-6.1', 'high']]);
assert.deepEqual(newResult.diagnostics, []);

assert.deepEqual(
  await thinkingScopePatterns(undefined, models, [{ provider: 'openai-codex', modelId: 'gpt-6.1', level: 'high' }], recent),
  ['openai-codex/gpt-6.1:high', 'openai-codex/gpt-5.5', 'google/gemini-3'],
  'a thinking-level change with no explicit scope retains all models'
);
assert.deepEqual(
  await thinkingScopePatterns(['openai-codex/*'], models, [{ provider: 'openai-codex', modelId: 'gpt-5.5', level: 'high' }], recent),
  ['openai-codex/gpt-6.1', 'openai-codex/gpt-5.5:high'],
  'a glob expands before one model is changed; unrelated providers stay unchecked'
);
assert.deepEqual(
  await thinkingScopePatterns(['openai-codex/gpt-6.1:high'], models, [{ provider: 'openai-codex', modelId: 'gpt-6.1', level: null }], recent),
  ['openai-codex/gpt-6.1'],
  'resetting thinking removes the suffix without changing favorites'
);
await assert.rejects(
  () => thinkingScopePatterns(['google/gemini-3'], models, [{ provider: 'openai-codex', modelId: 'gpt-5.5', level: 'high' }], recent),
  /model.thinking_requires_selection/,
  'in Pi 0.74 no per-model settings exist for unchecked models'
);
await assert.rejects(() => resolvePiModelScope([], models, {}), /model.scope_resolver_unavailable/);
console.log('Pi 0.74+ model scope and thinking compatibility OK');

// Run: node --experimental-strip-types pi-extension/reasoning-levels.test.ts
import assert from 'node:assert/strict';
import { exposedReasoningLevels, visibleReasoningLevel, REASONING_LEVEL_ORDER } from './reasoning-levels.ts';

const all = [...REASONING_LEVEL_ORDER];
const optional = ['off', 'low', 'medium', 'high', 'xhigh', 'max'];
const required = ['low', 'medium', 'high', 'xhigh', 'max'];
for (const provider of ['openai-codex', 'openai']) {
  for (const id of ['gpt-5.6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-terra']) {
    assert.deepEqual(exposedReasoningLevels({ provider, id, reasoning: true, thinkingLevelMap: { off: 'none', minimal: 'low' } }, all), optional, `${id} must not expose minimal`);
  }
  for (const id of ['gpt-6-astra', 'gpt-6.1-sol']) {
    assert.deepEqual(exposedReasoningLevels({ provider, id, reasoning: true, thinkingLevelMap: { off: null, minimal: 'low' } }, all), required, `${id} must not expose off or minimal`);
  }
}
// The Pi registry still sets the upper bound for locally configured models.
assert.deepEqual(exposedReasoningLevels({ provider: 'openai-codex', id: 'gpt-6.1-terra', reasoning: true }, ['off', 'low', 'medium']), ['off', 'low', 'medium']);
assert.deepEqual(exposedReasoningLevels({ provider: 'openai-codex', id: 'gpt-6.1-terra', reasoning: true, thinkingLevelMap: { off: null } }, all), optional.slice(1));
// Unknown provider: never assume the OpenAI chart applies, but don't show
// two different labels for the same API value.
assert.deepEqual(exposedReasoningLevels({ provider: 'vendor', id: 'reasoner', reasoning: true, thinkingLevelMap: { minimal: 'low', off: null } }, all), required);
assert.deepEqual(exposedReasoningLevels({ provider: 'vendor', id: 'reasoner', reasoning: true, thinkingLevelMap: { minimal: 'tiny', off: null } }, all), ['minimal', ...required]);
assert.deepEqual(exposedReasoningLevels({ provider: 'vendor', id: 'model', reasoning: false }, all), []);
assert.deepEqual(exposedReasoningLevels(null, all), []);
assert.deepEqual(exposedReasoningLevels({ provider: 'openai-codex', id: 'gpt-6.1-sol', reasoning: true }, ['low', 'medium', 'high']), ['low', 'medium', 'high']);
const sol = { provider: 'openai-codex', id: 'gpt-6.1-sol', reasoning: true, thinkingLevelMap: { off: null, minimal: 'low' } };
assert.equal(visibleReasoningLevel(sol, all, 'minimal'), 'low');
assert.equal(visibleReasoningLevel(sol, all, 'medium'), 'medium');
assert.equal(visibleReasoningLevel(sol, all, 'off'), null);
assert.equal(visibleReasoningLevel(sol, all, 'garbage'), null);
const terra = { provider: 'openai-codex', id: 'gpt-6.1-terra', reasoning: true, thinkingLevelMap: { off: 'none', minimal: null } };
assert.equal(visibleReasoningLevel(terra, all, 'minimal'), 'low');
assert.equal(visibleReasoningLevel(terra, all, 'off'), 'off');
console.log('documented OpenAI model efforts and Pi aliases: OK');

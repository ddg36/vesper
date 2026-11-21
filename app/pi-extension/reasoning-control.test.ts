// Run: node --experimental-strip-types pi-extension/reasoning-control.test.ts
import assert from 'node:assert/strict';
import { armed, endReasoning, reasoningBackend, serverRoot, setReasoningBudget, withReasoningBudget } from './reasoning-control.ts';

assert.equal(serverRoot('http://localhost:8080/v1'), 'http://localhost:8080');
assert.equal(serverRoot('http://localhost:8080/v1/'), 'http://localhost:8080');
assert.equal(serverRoot('http://localhost:8080'), 'http://localhost:8080');
assert.equal(serverRoot('https://box.lan/llama/v1'), 'https://box.lan/llama');

const payload = armed({ model: 'gemma', stream: true });
assert.equal(payload.reasoning_control, true);
assert.equal(payload.model, 'gemma');
assert.match(String(payload.reasoning_budget_message), /final answer/);
assert.equal(armed({ reasoning_budget_message: 'mine' }).reasoning_budget_message, 'mine');

// Never leak llama.cpp-specific parameters to a hosted API or to another
// local server offering an OpenAI-compatible endpoint.
const api = { provider: 'openai-codex', id: 'gpt-6.1-sol', api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api' };
assert.deepEqual(await reasoningBackend(api), { kind: 'api', budget: null });
await assert.rejects(setReasoningBudget(api, 1024), /reasoning.budget_local_only/);

const originalFetch = globalThis.fetch;
const calls: string[] = [];
(globalThis as any).fetch = async (input: string) => {
  calls.push(input);
  return new Response('{}', { status: 200, headers: { Server: input.includes('8088') ? 'llama.cpp' : 'other server' } });
};
try {
  const local = { provider: 'llama-cpp', id: 'qwen', api: 'openai-completions', baseUrl: 'http://localhost:8088/v1' };
  assert.deepEqual(await reasoningBackend(local), { kind: 'llama.cpp', budget: null });
  assert.deepEqual(await setReasoningBudget(local, 2048), { kind: 'llama.cpp', budget: 2048 });
  assert.deepEqual(await reasoningBackend(local), { kind: 'llama.cpp', budget: 2048 });
  assert.deepEqual(withReasoningBudget({ model: 'qwen', stream: true }, 2048), { model: 'qwen', stream: true, reasoning_budget: 2048 });
  assert.deepEqual(withReasoningBudget({ chat_template_kwargs: { preserve: true } }, 0), { reasoning_budget: 0, chat_template_kwargs: { preserve: true, enable_thinking: false } });
  assert.deepEqual(withReasoningBudget({ model: 'qwen' }, null), { model: 'qwen' });
  assert.deepEqual(withReasoningBudget({ model: 'qwen' }, -1), { model: 'qwen', reasoning_budget: -1 });
  await assert.rejects(setReasoningBudget(local, 70000), /reasoning.invalid_budget/);
  await assert.rejects(setReasoningBudget(local, 1.5), /reasoning.invalid_budget/);
  const other = { ...local, baseUrl: 'http://localhost:8089/v1' };
  assert.deepEqual(await reasoningBackend(other), { kind: 'api', budget: null });
  await assert.rejects(setReasoningBudget(other, 200), /reasoning.budget_local_only/);
  assert.deepEqual(calls, ['http://localhost:8088/health', 'http://localhost:8089/health']);
} finally {
  globalThis.fetch = originalFetch;
}

await assert.rejects(endReasoning(), /reasoning\.not_running/);
console.log('reasoning-control ok');

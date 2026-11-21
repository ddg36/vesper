// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/modelSelection.test.ts
import assert from 'node:assert/strict';
import { selectManualModel } from './modelSelection.ts';

{
  const calls: unknown[] = [];
  const chat = {
    run: async (command: Record<string, unknown>) => { calls.push(command); return {}; },
    refreshState: async () => { calls.push('refresh'); },
  };
  await selectManualModel(chat, 'openai-codex', 'gpt-6');
  assert.deepEqual(calls, [
    { type: 'set_model', provider: 'openai-codex', modelId: 'gpt-6' },
    { type: 'default-model', provider: 'openai-codex', modelId: 'gpt-6' },
    'refresh',
  ]);
}
{
  const calls: unknown[] = [];
  const chat = {
    run: async (command: Record<string, unknown>) => {
      calls.push(command);
      if (command.type === 'set_model') throw Error('selection rejected');
      return {};
    },
    refreshState: async () => { calls.push('refresh'); },
  };
  await assert.rejects(selectManualModel(chat, 'invalid', 'missing'), /selection rejected/);
  assert.deepEqual(calls, [{ type: 'set_model', provider: 'invalid', modelId: 'missing' }]);
}
{
  const calls: unknown[] = [];
  const chat = {
    run: async (command: Record<string, unknown>) => {
      calls.push(command);
      if (command.type === 'default-model') throw Error('could not persist');
      return {};
    },
    refreshState: async () => { calls.push('refresh'); },
  };
  await assert.rejects(selectManualModel(chat, 'pc-llama', 'Qwen3.6-35B-A3B'), /could not persist/);
  assert.deepEqual(calls.map(x => (x as any).type), ['set_model', 'default-model']);
}
console.log('manual model selection and persistence tests ok');

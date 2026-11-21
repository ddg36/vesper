// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/thinking.test.ts
// Settings must never bleed from llama.cpp to Codex or between conversations.
import assert from 'node:assert/strict';
import { chatThinking, keepChatThinking, chatLocalBudget, keepChatLocalBudget } from './thinking.ts';

const saved = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
};
assert.equal(chatThinking('chat-a', 'openai-codex/gpt-6.1-terra'), undefined);
keepChatThinking('chat-a', 'openai-codex/gpt-6.1-terra', 'high');
assert.equal(chatThinking('chat-a', 'openai-codex/gpt-6.1-terra'), 'high');
assert.equal(chatThinking('chat-a', 'llama-cpp/qwen'), undefined);
assert.equal(chatThinking('chat-b', 'openai-codex/gpt-6.1-terra'), undefined);
assert.equal(chatLocalBudget('chat-a', 'llama-cpp/qwen'), null);
keepChatLocalBudget('chat-a', 'llama-cpp/qwen', 2048);
assert.equal(chatLocalBudget('chat-a', 'llama-cpp/qwen'), 2048);
assert.equal(chatLocalBudget('chat-a', 'openai-codex/gpt-6.1-terra'), null);
assert.equal(chatLocalBudget('chat-b', 'llama-cpp/qwen'), null);
keepChatLocalBudget('chat-a', 'llama-cpp/qwen', 0);
assert.equal(chatLocalBudget('chat-a', 'llama-cpp/qwen'), 0);
keepChatLocalBudget('chat-a', 'llama-cpp/qwen', -1);
assert.equal(chatLocalBudget('chat-a', 'llama-cpp/qwen'), -1);
keepChatLocalBudget('chat-a', 'llama-cpp/qwen', null);
assert.equal(chatLocalBudget('chat-a', 'llama-cpp/qwen'), null);
// A chat-wide effort saved by the old UI has no model/provider provenance and
// cannot safely be reused for a different API or local model.
saved.set('vesper.chat.thinking', JSON.stringify({ 'chat-a': 'xhigh' }));
assert.equal(chatThinking('chat-a', 'llama-cpp/qwen'), undefined);
assert.equal(chatThinking('chat-a', 'openai-codex/gpt-6.1-terra'), 'high');
console.log('API thinking and llama.cpp budget storage isolation OK');

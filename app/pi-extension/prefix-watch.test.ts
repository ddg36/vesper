import assert from 'node:assert/strict';
import { prefixChanges, prefixOf } from './prefix-watch.ts';

const openai = (system: string, tools: string[]) => ({ messages: [{ role: 'system', content: system }, { role: 'user', content: 'hi' }], tools });
const a = prefixOf(openai('you are pi', ['read']));
assert.deepEqual(prefixOf({ ...openai('you are pi', ['read']), messages: [{ role: 'system', content: 'you are pi' }, { role: 'user', content: 'other' }] }), a, 'the conversation is not the prefix');
assert.deepEqual(prefixChanges(a, prefixOf(openai('you are pi', ['read', 'canvas']))), ['tools']);
assert.deepEqual(prefixChanges(a, prefixOf(openai('you are vesper', ['read']))), ['system']);
assert.deepEqual(prefixChanges(null, a), [], 'the first request is no change');
assert.notEqual(prefixOf({ system: [{ type: 'text', text: 'x' }], messages: [] }).system, prefixOf({ system: [{ type: 'text', text: 'y' }], messages: [] }).system, 'Anthropic keeps it apart');
console.log('prefix-watch ok');

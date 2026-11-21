// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/edits.test.ts
import assert from 'node:assert/strict';
import { editsOf, IMAGE_STATE, shown, STATE, swipesOf } from './edits.ts';

const path = [
  { type: 'context_edit', targetId: 'a1', replacement: { content: [{ type: 'text', text: 'Edited' }] } },
  { type: 'custom', customType: STATE, data: { edited: 'a1', shown: 'a1' } },
  { type: 'context_edit', targetId: 'u1', replacement: null },
  { type: 'custom', customType: STATE, data: { hidden: 'u1' } },
  { type: 'context_edit', targetId: 'a2', replacement: null },
  { type: 'custom', customType: STATE, data: { merged: 'a2', into: 'a1' } },
];
const edits = editsOf(path);
assert.deepEqual(shown({ entryId: 'a1', content: 'old' }, edits), { entryId: 'a1', content: [{ type: 'text', text: 'Edited' }], hidden: undefined, edited: true });
assert.deepEqual(shown({ entryId: 'u1', content: 'hi' }, edits), { entryId: 'u1', content: 'hi', hidden: true, edited: undefined }, 'hidden: still shown, dimmed');
assert.equal(shown({ entryId: 'a2', content: 'more' }, edits), null, 'merged into the reply it continued');
const plain = { entryId: 'x', content: 'x' };
assert.equal(shown(plain, edits), plain, 'untouched: the same object');
const back = editsOf([...path, { type: 'context_edit', targetId: 'u1', replacement: { content: 'hi' } }, { type: 'custom', customType: STATE, data: { shown: 'u1' } }]);
assert.equal(shown({ entryId: 'u1', content: 'hi' }, back)?.hidden, undefined, 'shown again');
const restored = editsOf([
  { type: 'context_edit', targetId: 'a1', replacement: { content: [{ type: 'text', text: 'changed' }] } },
  { type: 'custom', customType: STATE, data: { edited: 'a1' } },
  { type: 'context_edit', targetId: 'a1', replacement: { content: [{ type: 'text', text: 'original' }] } },
  { type: 'custom', customType: STATE, data: { restored: 'a1', shown: 'a1' } },
]);
assert.equal(shown({ entryId: 'a1', content: [{ type: 'text', text: 'original' }] }, restored)?.edited,
  undefined, 'restoring a reply clears edited badge but keeps its version history');

const t = (n: number) => new Date(1000 * n).toISOString();
const entries = [
  { id: 'u', type: 'message', parentId: null, timestamp: t(1), message: { role: 'user' } },
  { id: 'r1', type: 'message', parentId: 'u', timestamp: t(2), message: { role: 'assistant' } },
  { id: 'm', type: 'custom_message', parentId: 'u', timestamp: t(3) },
  { id: 'r2', type: 'message', parentId: 'm', timestamp: t(4), message: { role: 'assistant' } },
  { id: 'tool', type: 'message', parentId: 'r2', timestamp: t(5), message: { role: 'toolResult' } },
  { id: 'r3', type: 'message', parentId: 'tool', timestamp: t(6), message: { role: 'assistant' } },
];
assert.deepEqual(swipesOf(entries, 'r2'), { ids: ['r1', 'r2'], at: 1 }, 'the replies to the same message, through a mark');
assert.equal(swipesOf(entries, 'r3'), null, 'a later reply of the same turn is no swipe');
assert.equal(swipesOf(entries, 'u'), null);
const pics = editsOf([{ type: 'custom', customType: IMAGE_STATE, data: { target: 'p1', files: ['f1', 'f2'], at: 1 } }]);
assert.deepEqual((shown({ entryId: 'p1', content: 'x', details: { file: 'f1', prompt: 'cat' } } as any, pics) as any).details, { file: 'f1', prompt: 'cat', files: ['f1', 'f2'], at: 1 }, 'a picture swiped');
console.log('edits ok');

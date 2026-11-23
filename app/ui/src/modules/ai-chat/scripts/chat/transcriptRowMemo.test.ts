// Run: node --experimental-strip-types app/ui/src/modules/ai-chat/scripts/chat/transcriptRowMemo.test.ts
import assert from 'node:assert/strict';
import { sameTranscriptRowRenderInputs } from './transcriptRowMemo.ts';
const message = { role: 'assistant', content: [{ type: 'text', text: 'done' }], entryId: 'reply' };
const results = new Map();
const models: unknown[] = [];
const props = { message, chatId: 'chat1', language: 'en', live: false, busy: true, toolRuns: {}, results, generated: [],
  models, ghosts: {}, cast: null, checkpointVersion: 1, lastReply: false,
  thinkingOpen: false, toolsOpen: false, expandRedraw: 0, openedMedia: null, lastCompaction: null,
  render: () => null };
assert.equal(sameTranscriptRowRenderInputs(props as any, { ...props, render: () => 'new VNode' } as any), true,
  'parent streams should not invoke completed row render closures');
assert.equal(sameTranscriptRowRenderInputs(props as any, { ...props, message: { ...message } } as any), false);
assert.equal(sameTranscriptRowRenderInputs(props as any, { ...props, busy: false } as any), false,
  'buttons need to unlock when the turn ends');
assert.equal(sameTranscriptRowRenderInputs(props as any, { ...props, openedMedia: 1 } as any), false,
  'media actions must receive new gallery state');
assert.equal(sameTranscriptRowRenderInputs(props as any, { ...props, checkpointVersion: 2 } as any), false);
assert.equal(sameTranscriptRowRenderInputs(props as any, { ...props, cast: { id: 'character' } } as any), false);
assert.equal(sameTranscriptRowRenderInputs(props as any, { ...props, language: 'es' } as any), false,
  'switching languages must refresh translated message controls');
assert.equal(sameTranscriptRowRenderInputs({ ...props, message: { role: 'custom', content: [] } } as any,
  { ...props, message: { role: 'custom', content: [] } } as any), false);

console.log('static transcript row memoization respects live state changes');

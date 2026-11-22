import assert from 'node:assert/strict';
import { sameTranscriptRenderInputs as eq } from './transcriptRenderMemo.ts';

const transcript = { messages: [{ role: 'assistant', content: 'Response' }] };
const base = { chatId: 'a', transcript, contextTokens: 1024, models: [],
  ghosts: {}, expand: { thinking: false, tools: false, redraw: 0 } };
assert.ok(eq(base, { ...base, expand: { ...base.expand } }));
assert.ok(eq({ ...base, onInput: () => {} }, { ...base, onInput: () => {} }),
  'unrelated composer callbacks should not force transcript updates');
for (const changed of [
  { chatId: 'b' }, { transcript: { ...transcript } }, { contextTokens: 1025 },
  { pending: { phase: 'sending' } }, { checkpointVersion: [] },
  { ghosts: {} }, { expand: { ...base.expand, thinking: true } },
  { expand: { ...base.expand, redraw: 1 } }, { cast: { solo: null } },
]) assert.ok(!eq(base, { ...base, ...changed }), 'display state must not be skipped: ' + Object.keys(changed));
assert.ok(!eq({ ...base, cast: {} }, { ...base, cast: {} }), 'character scene must update');
console.log('transcript redraw barrier: ok');

// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/compaction.test.ts
import assert from 'node:assert/strict';
import { applyEvent, emptyTranscript } from './transcript.ts';

let t = applyEvent(emptyTranscript, { type: 'agent_start' }, 1000);
t = applyEvent(t, { type: 'compaction_start', reason: 'threshold' }, 2000);
assert.equal(t.compacting, 'threshold');
assert.equal(applyEvent(t, { type: 'compaction_end', aborted: true }, 3000).compacting, undefined, 'it ends with the compaction (even aborted)');
assert.equal(applyEvent(t, { type: 'agent_settled' }, 3000).compacting, undefined, 'and when the turn settles');
assert.equal(applyEvent(t, { type: 'vesper_process_exit' }, 3000).compacting, undefined, 'and if Pi exits');
console.log('compaction ok');

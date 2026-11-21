// node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/loop.test.ts
import assert from 'node:assert/strict';
import { loopRounds } from './loop.ts';

const messages = [
  { role: 'user', content: 'old' },
  { role: 'assistant', content: 'Round 9: match 99/100' },
  { role: 'user', content: 'Visual loop…' },
  { role: 'assistant', content: [{ type: 'text', text: 'Round 1: match 40/100\n- header too tall' }, { type: 'toolCall' }] },
  { role: 'toolResult', content: 'Round 7: match 1/100' },
  { role: 'assistant', content: [{ type: 'text', text: '**Ronda 2: coincidencia 75 / 100**, round 2: match 78/100 (corrected)' }] },
];
assert.deepEqual(loopRounds(messages), [{ round: 1, match: 40 }, { round: 2, match: 78 }], 'this turn only, assistant text only, a round said again keeps the last');
assert.deepEqual(loopRounds([{ role: 'user', content: 'hi' }]), []);
console.log('loop ok');

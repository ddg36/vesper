import assert from 'node:assert/strict';
import { EXPRESSION_LOOKS, expressionEdit, expressionJobs, styled } from './expressions.ts';
import { LABELS } from './sprites.ts';

assert.equal(Object.keys(EXPRESSION_LOOKS).length, LABELS.length, 'every emotion has its look');
const missing = expressionJobs({ joy: 'j', neutral: 'n' }, 2, false, 100);
assert.equal(missing.length, LABELS.length * 2 - 2, 'only what the pack lacks');
assert.ok(!missing.some(j => j.key === 'joy') && missing.some(j => j.key === 'joy#2'));
assert.equal(expressionJobs({ joy: 'j' }, 1, true, 0).length, LABELS.length, 'all again over a new body');
const fear = missing.find(j => j.key === 'fear')!;
assert.equal(expressionEdit(fear, 'Rebecca'), "Change Rebecca's facial expression to: scared, wide eyes, trembling lips; and the pose to: cowering, hands near face");
assert.equal(expressionEdit(missing.find(j => j.key === 'amusement')!, 'Rebecca'), "Change Rebecca's facial expression to: amused grin, laughing eyes", 'most only the face');
assert.ok(missing.filter(j => j.key.endsWith('#2')).every(j => j.seed === 102), 'one seed per variation');
assert.equal(styled('best quality, {prompt}', 'pink hair'), 'best quality, pink hair');
assert.equal(styled('best quality', 'pink hair'), 'best quality, pink hair');
assert.equal(styled('', 'pink hair'), 'pink hair');
console.log('expressions ok');

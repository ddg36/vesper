import assert from 'node:assert/strict';
import { actionsFor, quoteOf, searchSeed, SENDS } from './selection.ts';

assert.deepEqual(actionsFor('the cache keeps the prefix', false).main, ['explain', 'summarize', 'ask', 'copy']);
assert.deepEqual(actionsFor('const x = 1', true).main, ['explain_code', 'bugs', 'ask', 'copy'], 'code gets code actions');
assert.equal(actionsFor('TypeError: x is undefined', false).main[0], 'fix', 'an error offers Fix first');
assert.equal(quoteOf('one\n\ntwo\n', false), '> one\n>\n> two', 'a quote per line, no trailing blanks');
assert.equal(quoteOf('let a = 1;\n', true), '```\nlet a = 1;\n```');
for (const a of [...actionsFor('x', false).main, ...actionsFor('x', true).more]) assert.equal(SENDS.has(a), !['ask', 'copy', 'note', 'elsewhere', 'task'].includes(a));
assert.equal(searchSeed('**Cache** RAM'), 'cache ram', 'a short selection as it is, without marks');
assert.equal(searchSeed('the gradient goes from crimson to black'), 'gradient crimson black', 'a long one as its longest words');
console.log('selection ok');

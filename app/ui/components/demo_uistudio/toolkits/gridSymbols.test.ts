import assert from 'node:assert/strict';
import { GRID_SYMBOL_GROUPS, isSingleGridSymbol, isGridTextStamp, fitsGridCell } from './gridSymbols.ts';
const symbols = GRID_SYMBOL_GROUPS.flatMap(group => [...group.symbols]);
assert.ok(GRID_SYMBOL_GROUPS.length >= 6);
assert.equal(new Set(symbols).size, symbols.length, 'one symbol must belong to only one category');
assert.ok(GRID_SYMBOL_GROUPS.filter(g => g.id !== 'emoticons').flatMap(g => [...g.symbols]).every(isSingleGridSymbol));
assert.ok(GRID_SYMBOL_GROUPS.find(g => g.id === 'emoticons')?.symbols.includes(':)'));
assert.ok(!isSingleGridSymbol('❤️'));
assert.ok(!isSingleGridSymbol('😀'));
assert.ok(!isSingleGridSymbol('👨‍💻'));
console.log('grid symbol palette ok');

assert.ok(isGridTextStamp(':)'));
assert.ok(isGridTextStamp('[AI 1]'));
assert.ok(isGridTextStamp('<= =>'));
assert.equal(isGridTextStamp(''), false);
assert.equal(isGridTextStamp('A'.repeat(13)), false);
assert.equal(isGridTextStamp('😀'), false);
assert.equal(isGridTextStamp('hello\nworld'), false);
assert.equal(isGridTextStamp('❤️'), false);

assert.ok(fitsGridCell(':)', 8, () => 8));
assert.ok(!fitsGridCell('♔', 8, () => 10));
assert.ok(!fitsGridCell('×', 8, () => 9));
assert.ok(!fitsGridCell('o_O', 8, ch => ch === '_' ? 9 : 8));

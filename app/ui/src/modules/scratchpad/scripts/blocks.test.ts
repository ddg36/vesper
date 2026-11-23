import assert from 'node:assert/strict';
import { blankGrid, gridOf, blockHeadings, blockMarkdown, blockTitleLevel, filterTypes, gridErase, gridWrite, normalize, noteMarkdown, rowChange, rowsChecked, spliceRows, stats, typeOf, type Block } from './blocks.ts';

const b = (type: string, text: string, data: Record<string, any> = {}): Block => ({ id: type, note_id: 'n', type, text, data, updated_at: 0 });

assert.deepEqual(rowsChecked({ checked: [true, false] }, 3), [true, false, false], 'one entry per row, missing = not done');
assert.deepEqual(rowsChecked({ checked: true }, 2), [true, false], 'a block from before rows: its one row');
assert.deepEqual(rowsChecked({}, 1), [false]);

assert.equal(blockMarkdown(b('todo', 'a\nb', { checked: [false, true] })), '- [ ] a\n- [x] b');
// A row that already carries its own task bracket does not get a second one.
assert.equal(blockMarkdown(b('todo', '[x] done\n[ ] open\nplain', { checked: [false, false, true] })), '- [x] done\n- [ ] open\n- [x] plain');
assert.equal(blockMarkdown(b('bullet', 'a\nb')), '- a\n- b');
assert.equal(blockMarkdown(b('quote', 'a\n')), '> a\n> ');

// Markdown export must keep every reference dot and its original position.
const gridDrawing = '       \n  ┌──┐ \n  │  │ \n  └──┘ \n       ';
const drawingMarkdown = blockMarkdown(b('drawing', '', { mode: 'grid', cells: gridDrawing }));
assert.ok(drawingMarkdown.startsWith('Vesper Grid (· = empty cell)\n```text\n'));
assert.ok(drawingMarkdown.includes('··┌──┐·'));
assert.ok(drawingMarkdown.includes('··│··│·'));
assert.equal(drawingMarkdown.split('\n').length, 8, 'blank border rows survive export');
assert.ok(noteMarkdown('Shapes', [b('drawing', '', { mode: 'grid', cells: gridDrawing })]).includes(drawingMarkdown));

assert.equal(blockMarkdown(b('mini_table', '', { columns: ['A', 'B'], rows: [['1', '2']] })), '| A | B |\n| --- | --- |\n| 1 | 2 |');
assert.equal(blockMarkdown(b('code', 'x = 1', { lang: 'python' })), '```python\nx = 1\n```');
assert.equal(noteMarkdown('Plan', [b('heading_2', 'Now'), b('divider', '')]), '# Plan\n\n## Now\n\n---');

// Optional block titles are semantic headings only in reading/export. The
// existing block type and body are preserved, and untitled blocks are plain.
const titled = b('paragraph', 'Just body text', { label: 'Section', title_level: 3 });
assert.equal(blockMarkdown(titled), '### Section\n\nJust body text');
assert.equal(noteMarkdown('Plan', [titled, b('paragraph', 'No title')]), '# Plan\n\n### Section\n\nJust body text\n\nNo title');
assert.deepEqual(blockHeadings(titled), [{ text: 'Section', level: 3 }]);
assert.deepEqual(blockHeadings(b('paragraph', 'No title')), []);
assert.equal(blockTitleLevel(b('paragraph', '', { label: 'Old note' })), 2, 'legacy title defaults to H2');
assert.equal(blockMarkdown(b('paragraph', 'Body', { label: 'Old note' })), '## Old note\n\nBody');
assert.equal(blockTitleLevel(b('paragraph', '', { title_level: 6 })), 2, 'invalid heading levels fall back safely');
assert.equal(blockMarkdown(b('paragraph', 'Only text', { title_level: 1 })), 'Only text');
assert.equal(blockMarkdown(b('paragraph', '', { label: 'Heading only', title_level: 2 })), '## Heading only', 'a title-only block is valid');
assert.equal(blockMarkdown(b('heading_2', 'Same', { label: 'Same', title_level: 1 })), '# Same', 'do not duplicate matching legacy headings');
assert.deepEqual(blockHeadings(b('heading_2', 'Other', { label: 'Section', title_level: 3 })), [
  { text: 'Section', level: 3 }, { text: 'Other', level: 2 },
], 'distinct headings are preserved');
assert.equal(blockMarkdown(b('image', 'alt', { label: 'Visual', file_id: 'f1' })).startsWith('## Visual\n\n![alt]('), true);
assert.equal(stats([titled, b('paragraph', 'No title')]).sections, 1, 'statistics count titled blocks');

const s = stats([b('heading_1', 'Title'), b('paragraph', 'one two three'), b('todo', 'x\ny\nz', { checked: [true, false, true] }), b('divider', '')]);
assert.deepEqual([s.blocks, s.words, s.sections, s.tasks, s.done], [3, 7, 1, 3, 2]);

assert.equal(typeOf('todo').tone, 'list');
assert.equal(typeOf('nothing').type, 'paragraph', 'an unknown type reads as text');
assert.deepEqual(filterTypes('tab', t => ({ mini_table: 'Table' } as Record<string, string>)[t] ?? t), ['mini_table']);
assert.equal(filterTypes('', t => t).length, 17);

assert.equal(normalize('a  \r\n b\n\n\n\nc'), 'a\n b\n\nc');

assert.deepEqual(rowChange('a\nb\nc', 'a\nX\nY\nc'), { at: 1, removed: 1, added: 2 });
assert.deepEqual(rowChange('a\nb', 'a\nb\nc'), { at: 2, removed: 0, added: 1 });
assert.deepEqual(rowChange('a\nb\nc', 'a\nc'), { at: 1, removed: 1, added: 0 });
assert.deepEqual(spliceRows([true, false, true], 1, 1, 2, false), [true, false, false, true], 'the check of row 3 follows it down');

const g = blankGrid(2, 4);
assert.equal(g, '    \n    ', 'empty cells are spaces: the dots are only drawn behind them');
const w = gridWrite(g, 2, 'abc');
assert.equal(w.grid, '  ab\nc   ', 'typing replaces cells and skips the line break');
assert.equal(w.at, 6);
assert.equal(gridErase(w.grid, 3, 6), '  a \n    ', 'erasing empties cells, never removes them');
assert.equal(gridWrite(g, 9, 'zz').grid, '    \n    ', 'past the end nothing is written');
assert.equal(gridOf({ grid: '.a.\n...' }), ' a \n   ', 'an older grid: its dots were empty cells');
assert.equal(gridOf({ cells: '.a.', grid: 'x' }), '.a.', 'cells win, and a dot there is a drawn dot');

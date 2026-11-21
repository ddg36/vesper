import assert from 'node:assert/strict';
import { arrow, blankGrid, bounds, clamp, connect, crop, cropAt, describe, PIECES, shade, textWithCoordinates, withRulers, wrap, writeWrapped, extent, EMPTY, combine, connected, place, erase, eraseStroke, fill, fillMask, fillRegion, line, maskRect, maskText, move, moveMask, pattern, patternMask, rect, region, resize, runs, segment, shiftMask, stamp, texture, toCells, toGrid, toMarkdown, toDotMarkdown, fromDotMarkdown, pasteGrid } from './dotgrid.ts';

// Written with dots for legibility; the grid itself holds spaces.
const blank = (rows: number, cols: number) => toCells(Array.from({ length: rows }, () => ' '.repeat(cols)).join('\n'));
const draw = (cells: ReturnType<typeof blank>) => toGrid(cells).replaceAll(' ', '.').split('\n');

assert.deepEqual(draw(rect(blank(3, 5), { r: 0, c: 0 }, { r: 2, c: 4 }, 'box')), ['┌───┐', '│...│', '└───┘'], 'a box');
assert.deepEqual(draw(line(line(blank(3, 3), { r: 1, c: 0 }, { r: 1, c: 2 }, 'box'), { r: 0, c: 1 }, { r: 2, c: 1 }, 'box')),
  ['.│.', '─┼─', '.│.'], 'crossing lines join');
assert.deepEqual(draw(line(rect(blank(3, 6), { r: 0, c: 0 }, { r: 2, c: 3 }, 'box'), { r: 1, c: 3 }, { r: 1, c: 5 }, 'box')),
  ['┌──┐..', '│..├──', '└──┘..'], 'a line leaving a box side makes a T');
assert.deepEqual(draw(line(blank(3, 3), { r: 0, c: 0 }, { r: 2, c: 2 }, 'box')), ['──┐', '..│', '..│'], 'unaligned box line: an elbow');
assert.deepEqual(draw(arrow(blank(1, 4), { r: 0, c: 0 }, { r: 0, c: 3 }, 'box')), ['───→']);
assert.deepEqual(draw(arrow(blank(3, 3), { r: 0, c: 0 }, { r: 2, c: 2 }, 'box')), ['──┐', '..│', '..↓'], 'the head follows the last run');
assert.deepEqual(draw(line(blank(3, 3), { r: 0, c: 0 }, { r: 2, c: 2 }, '*')), ['*..', '.*.', '..*'], 'other brushes: a straight segment');
assert.equal(segment({ r: 0, c: 0 }, { r: 1, c: 4 }).length, 5);
assert.deepEqual(draw(stamp(blank(1, 3), { r: 0, c: 1 }, { r: 0, c: 1 }, 'box')), ['.─.'], 'the pen with a box brush draws box-line ink');
assert.deepEqual(draw(fill(rect(blank(4, 4), { r: 0, c: 0 }, { r: 3, c: 3 }, '#'), { r: 1, c: 1 }, '░')), ['####', '#░░#', '#░░#', '####'], 'fill stays inside');
assert.deepEqual(draw(erase(rect(blank(3, 3), { r: 0, c: 0 }, { r: 2, c: 2 }, '#'), { r: 0, c: 0 }, { r: 1, c: 1 })), ['..#', '..#', '###']);
assert.deepEqual(draw(resize(toCells('ab\ncd'), 3, 3)), ['ab.', 'cd.', '...'], 'growing keeps the drawing');
assert.deepEqual(draw(resize(toCells('abc\ndef'), 1, 2)), ['ab'], 'shrinking crops it');
assert.equal(crop('     \n     ', 1), null, 'a blank grid has nothing to copy');
assert.deepEqual(crop('      \n  ab  \n  c   \n      ', 1), ['    ', ' ab ', ' c  ', '    '], 'cropped to what is drawn, one empty cell around');
assert.deepEqual(crop('ab\ncd', 1), ['    ', ' ab ', ' cd ', '    '], 'the margin goes past the grid edge too');
assert.deepEqual(crop('  x\n   \n y ', 0), [' x', '  ', 'y '], 'no margin: the bounding box only');

// ---- What a model reads ----
assert.deepEqual(cropAt('   \n x \n   ', 0), { rows: ['x'], top: 1, left: 1 }, 'cropped, and where it sat on the grid');
assert.deepEqual(extent(toCells('   \n  x\n   ')), { top: 1, left: 2, bottom: 1, right: 2 });
assert.equal(withRulers(['ab', 'c'], 0, 0), '    01\n0 │ ab\n1 │ c', 'one digit per header line; each row numbered');
assert.equal(withRulers(['x'], 4, 12), '    1\n    2\n4 │ x', 'a column of two digits reads downwards');
assert.equal(withRulers(['x'], 9, 8), '    8\n9 │ x', 'one-digit columns: one header line');
assert.equal(withRulers(['abc'], 0, 9), '     11\n    901\n0 │ abc', 'a number shorter than the widest leaves its leading place blank');
assert.equal(textWithCoordinates('     \n     ', []), null, 'nothing to say about a blank grid');
assert.equal(textWithCoordinates('   \n  x', [{ name: 'tip', top: 1, left: 2, rows: 1, cols: 1 }]),
  '```text\n    2\n1 │ x\n```\nRegions:\n- tip: row 1, column 2, 1 rows × 1 columns', 'coordinates are the grid’s own, regions follow');

const sample = ['          ', '  ┌────┐  ', '  │ Hi │  ', '  └────┘  ', '   ok  go '].join('\n');
const seen = describe(sample, [{ name: 'a', top: 0, left: 0, rows: 1, cols: 1 }]);
assert.deepEqual(seen.boxes, [{ top: 1, left: 2, rows: 3, cols: 6, text: ['Hi'] }], 'a box and the text inside it');
assert.deepEqual(seen.texts, [{ row: 4, col: 3, text: 'ok' }, { row: 4, col: 7, text: 'go' }], 'texts outside, split at two spaces');
assert.equal(seen.regions.length, 1);
const nested = describe(['┌──────────┐', '│ outer    │', '│ ┌──┐     │', '│ │in│     │', '│ └──┘     │', '└──────────┘'].join('\n'));
assert.deepEqual(nested.boxes.map(b => b.text), [['outer'], ['in']], 'the innermost box owns a text');
assert.deepEqual(describe('┌──┐\n│ab\n└──┘').boxes, [], 'an open outline is not a box');
assert.deepEqual(describe('a b  c').texts.map(t => t.text), ['a b', 'c'], 'one space joins words, two split texts');

assert.deepEqual(shade([[255, 255], [0, 128]]), ['  ', '█▒'], 'the darker, the fuller');
assert.deepEqual(shade([[255, 250, 0]]), ['  █'], 'a faint cell is empty');
assert.deepEqual(shade([[200, 200]]), ['██'], 'stretched: the darkest cell is the fullest, however light the picture');

// ---- Connecting and writing ----
const level = connect(toCells(['┌──┐      ┌──┐', '│  │      │  │', '└──┘      └──┘'].join('\n')), { top: 0, left: 0, rows: 3, cols: 4 }, { top: 0, left: 10, rows: 3, cols: 4 });
assert.deepEqual(draw(level!), ['┌──┐......┌──┐', '│..│─────→│..│', '└──┘......└──┘'], 'level boxes: a straight arrow, side to side');
const z = toGrid(connect(blank(7, 20), { top: 0, left: 0, rows: 3, cols: 4 }, { top: 4, left: 10, rows: 3, cols: 4 })!);
assert.ok(z.includes('→') && z.includes('┐') && z.includes('└'), 'boxes not level: a Z in box lines that ends in a head');
assert.equal(connect(blank(5, 8), { top: 0, left: 0, rows: 3, cols: 4 }, { top: 1, left: 2, rows: 3, cols: 4 }), null, 'overlapping boxes: nothing to connect');
assert.deepEqual(wrap('aa bb cc', 5), ['aa bb', 'cc'], 'wrapped at spaces');
assert.deepEqual(wrap('abcdefgh', 3), ['abc', 'def', 'gh'], 'a long word is cut');
assert.deepEqual(wrap('a\n\nb', 5), ['a', '', 'b'], 'a blank paragraph keeps its line');
assert.deepEqual(draw(writeWrapped(blank(3, 6), { top: 0, left: 1, bottom: 1, right: 4 }, 'ab cd ef')), ['.ab...', '.cd...', '......'], 'written into the box, wrapped to its width');
assert.deepEqual(PIECES.filter(([, art]) => new Set(art.split('\n').map(r => Array.from(r).length)).size !== 1).map(([id]) => id), [], 'every piece is rectangular');
assert.equal(toMarkdown('     \n ┌─┐ \n └─┘ \n     '), '```text\n ┌─┐\n └─┘\n```', 'copied as text: no trailing space, no empty rows around');

// --- Text-first exchange: show empty cells only on copy, not while editing. ---
const house = '       \n o ┌─┐ \n/|\\│ │ \n/ \\└─┘ \n       ';
const visible = toDotMarkdown(house);
assert.ok(visible?.startsWith('Vesper Grid (· = empty cell)\n```text\n'), 'empty cells are described so a text-only AI can interpret the drawing');
assert.ok(visible?.includes('·o·┌─┐·'), 'leading, internal and trailing empty cells have one visible dot each');
assert.ok(!visible?.includes('  '), 'no collapsing double spaces remain in the illustration');
assert.ok(visible?.includes('\n```'), 'drawing is wrapped in a normal Markdown code fence');
assert.deepEqual(fromDotMarkdown(visible!), house, 'the copied drawing pastes back with the same rows and columns including blank borders');
assert.equal(toDotMarkdown('    \n    '), null, 'blank grid does not create meaningless clipboard text');
const actualMiddot = ' o·o  \n ...  ';
const copiedMiddot = toDotMarkdown(actualMiddot)!;
assert.ok(copiedMiddot.startsWith('Vesper Grid (∙ = empty cell)'), 'a painted middot stays ink: an unused marker is chosen');
assert.equal(fromDotMarkdown(copiedMiddot), actualMiddot, 'literal dots, middots and spaces round-trip without ambiguity');
assert.equal(fromDotMarkdown('···\n·x·'), null, 'normal pasted text with dots is never silently decoded');
const literalFence = ' a```z ';
const longFence = toDotMarkdown(literalFence)!;
assert.ok(longFence.includes('\n````text\n'), 'fences in a drawing cannot prematurely end its Markdown code block');
assert.equal(fromDotMarkdown(longFence), literalFence, 'fenced drawings still round-trip without losing backticks');
assert.equal(fromDotMarkdown('```text\n···\n```'), null, 'an ordinary code fence is not decoded');
assert.equal(fromDotMarkdown('Vesper Grid (· = empty cell)\n```text\n·x\n···\n```'), null, 'malformed nonrectangular drawings do not import');
assert.equal(fromDotMarkdown(visible!.replaceAll('\n', '\r\n')), house, 'Windows CRLF is accepted');
const samplePaste = '......\n......\n......'.replaceAll('.', ' ');
assert.equal(pasteGrid(samplePaste, 2, 'ab\ncd'), '  ab  \n  cd  \n      ', 'reimport respects two rows instead of flattening them');
assert.equal(pasteGrid(samplePaste, 5, 'ab\ncd'), '     a\n     c\n      ', 'pasting clips to the grid without resizing it');
assert.equal(pasteGrid('12345\n67890', 0, '   \n XY'), '   45\n XY90', 'imported empty cells really clear the destination');
assert.equal(house.includes('·'), false, 'visual placeholder is never saved in the editable source');
assert.equal(pasteGrid(blankGrid(5, 7), 0, fromDotMarkdown(toDotMarkdown(house)!)!), house, 'copying a 5×7 drawing and pasting into an equal grid loses no border cells');

assert.deepEqual(draw(fillRegion(blank(3, 4), { r: 1, c: 0 }, { r: 1, c: 3 }, '-')), ['....', '----', '....'], 'a selected row takes the key pressed');
assert.deepEqual(draw(fillRegion(blank(3, 3), { r: 2, c: 1 }, { r: 0, c: 1 }, '|')), ['.|.', '.|.', '.|.'], 'a column, selected upwards');
assert.deepEqual(clamp(blank(3, 4), { r: 9, c: -2 }), { r: 2, c: 0 }, 'a selection stays on the grid');
assert.equal(region(toCells('abcd\nefgh'), { r: 1, c: 2 }, { r: 0, c: 1 }), 'bc\nfg', 'the region, whichever corner came first');
assert.deepEqual(draw(move(toCells('ab..\ncd..'), { r: 0, c: 0 }, { r: 1, c: 1 }, 0, 2)).map(r => r.replaceAll(' ', '.')), ['..ab', '..cd'], 'moving leaves empty cells behind');
assert.deepEqual(draw(move(toCells('ab\n..'), { r: 0, c: 0 }, { r: 0, c: 1 }, 1, 1)), ['..', '.a'], 'what falls off the grid is lost');
// Textures (dots are empty cells in these pictures).
const tex = (kind: any, a = { r: 0, c: 0 }, b = { r: 0, c: 4 }, rows = 1, cols = 5, ramp?: string) => draw(texture(blank(rows, cols), a, b, kind, ramp));
assert.deepEqual(tex('grad_h'), ['.░▒▓█'], 'a gradient along the drag');
assert.deepEqual(tex('grad_h', { r: 0, c: 4 }, { r: 0, c: 0 }), ['█▓▒░.'], 'dragged the other way, it turns around');
assert.deepEqual(tex('grad_v', { r: 0, c: 0 }, { r: 4, c: 0 }, 5, 1), ['.', '░', '▒', '▓', '█']);
assert.deepEqual(tex('grad_h', { r: 0, c: 0 }, { r: 0, c: 4 }, 1, 5, ' .:*#'), ['..:*#'], 'the person\'s own ramp');
const radial = tex('radial', { r: 0, c: 0 }, { r: 4, c: 8 }, 5, 9);
assert.equal(radial[2][4], '█', 'radial: solid at the center');
assert.equal(radial[0][0], '.', 'and empty at the corners');
const half = tex('halftone', { r: 0, c: 0 }, { r: 3, c: 15 }, 4, 16);
assert.ok(half.every(row => row.startsWith('.') && row.endsWith('█')), 'halftone: two tones, sparse to dense along the drag');
assert.ok(half.join('').replaceAll('.', '').length > 20 && half.join('').replaceAll('█', '').length > 20, 'and both tones, mixed');
assert.deepEqual(tex('checker', { r: 0, c: 0 }, { r: 1, c: 7 }, 2, 8), ['██..██..', '..██..██'], 'checker: two columns make a square');
assert.deepEqual(tex('hatch', { r: 0, c: 0 }, { r: 1, c: 7 }, 2, 8), ['╱...╱...', '...╱...╱']);
assert.deepEqual(tex('bricks', { r: 0, c: 0 }, { r: 3, c: 11 }, 4, 12), ['──┬───────┬─', '..│.......│.', '──┴───┬───┴─', '......│.....'], 'bricks: courses offset, joined');
const waves = tex('waves', { r: 0, c: 0 }, { r: 2, c: 15 }, 3, 16);
assert.notEqual(waves[0], waves[1], 'waves shift row by row');
assert.deepEqual(draw(pattern(blank(2, 7), { r: 0, c: 0 }, { r: 1, c: 6 }, '-=')), ['-=-=-=-', '-=-=-=-'], 'a pattern repeats along the row');
// Selections of any shape: Shift adds a drag, Ctrl takes it away.
const L = combine(combine(maskRect({ r: 0, c: 0 }, { r: 2, c: 2 }), maskRect({ r: 0, c: 3 }, { r: 0, c: 5 }), 'add'), maskRect({ r: 1, c: 1 }, { r: 1, c: 1 }), 'remove');
assert.equal(L.size, 11, '9 + 3 - 1');
assert.deepEqual(bounds(L), { top: 0, left: 0, bottom: 2, right: 5 });
assert.deepEqual(runs(L), [{ r: 0, c: 0, n: 6 }, { r: 1, c: 0, n: 1 }, { r: 1, c: 2, n: 1 }, { r: 2, c: 0, n: 3 }], 'the overlay: runs per row');
assert.deepEqual(draw(fillMask(blank(3, 6), L, '#')), ['######', '#.#...', '###...'], 'a key fills only the selected cells');
assert.deepEqual(draw(patternMask(blank(1, 6), maskRect({ r: 0, c: 1 }, { r: 0, c: 5 }), '-=')), ['.-=-=-'], 'a pattern from the selection\'s left edge');
assert.equal(maskText(toCells('abc\ndef'), combine(maskRect({ r: 0, c: 0 }, { r: 0, c: 0 }), maskRect({ r: 1, c: 2 }, { r: 1, c: 2 }), 'add')), 'a  \n  f', 'copying a shape: the rest of its rectangle empty');
assert.deepEqual(draw(moveMask(toCells('ab..'), maskRect({ r: 0, c: 0 }, { r: 0, c: 1 }), 0, 2)), ['..ab'], 'carrying the selected cells');
assert.equal(shiftMask(blank(2, 2), maskRect({ r: 0, c: 0 }, { r: 1, c: 1 }), 0, 1).size, 2, 'moving a selection drops what leaves the grid');
assert.deepEqual(draw(texture(blank(1, 5), { r: 0, c: 0 }, { r: 0, c: 4 }, 'grad_h', undefined, new Set(['0,1', '0,3']))), ['.░.▓.'], 'a texture only over the selected cells');
const shape = toCells('##..\n#..#\n...#');
assert.equal(connected(shape, { r: 0, c: 0 }).size, 3, 'the wand takes the connected cells holding the same');
assert.equal(connected(shape, { r: 0, c: 2 }).size, 7, 'empty cells too, while they touch');
assert.deepEqual(draw(place(toCells('abcd\nefgh'), 'X Y\n Z', 0, 1)), ['aXcY', 'efZh'], 'a stamp: its spaces keep what is under them');
assert.deepEqual(draw(place(blank(2, 2), 'xyz', 1, 1)), ['..', '.x'], 'and what falls off the grid is dropped');
console.log('dotgrid ok');

// Pen must honor every selected brush, including connected box characters.
assert.equal(toGrid(stamp(toCells('    '), { r: 0, c: 0 }, { r: 0, c: 3 }, 'box')), '────');
assert.equal(toGrid(stamp(toCells('    '), { r: 0, c: 0 }, { r: 0, c: 3 }, '#')), '####');
assert.equal(toGrid(stamp(toCells('   '), { r: 0, c: 1 }, { r: 0, c: 1 }, 'box')), ' ─ ');

assert.equal(toGrid(eraseStroke(toCells('######'), { r: 0, c: 1 }, { r: 0, c: 4 })), '#    #', 'Ctrl+pen erases only the touched cells');
assert.equal(toGrid(eraseStroke(toCells('###\n###\n###'), { r: 0, c: 0 }, { r: 2, c: 2 })), ' ##\n# #\n## ', 'fast diagonal eraser movement has no gaps');

assert.equal(toGrid(stamp(toCells('        '), { r: 0, c: 2 }, { r: 0, c: 2 }, ':)')), '  :)    ', 'text emoticons occupy separate grid cells');
assert.equal(toGrid(stamp(toCells('      '), { r: 0, c: 4 }, { r: 0, c: 4 }, '<3')), '    <3', 'stamps clip to the grid edge');

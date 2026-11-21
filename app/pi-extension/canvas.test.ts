// Run: node --experimental-strip-types pi-extension/canvas.test.ts
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canvasFiles, canvasList, canvasNotice, canvasReply, canvasState, canvasTurn, canvasWrite, inside, linesOfText, noteOf, pictureOf, underCanvas, healedHistory, noticesFirst, canvasRootOf, snapshot, listVersions, canvasCheckpoint, canvasVersion, canvasRestore } from './canvas.ts';

const cwd = mkdtempSync(join(tmpdir(), 'vesper-canvas-'));
const at = (...p: string[]) => join(cwd, ...p);
try {
  // Paths stay inside the chat's folder; the panel only writes under .vesper/canvas/.
  assert.equal(inside(cwd, '../x'), null);
  assert.equal(inside(cwd, '/etc/passwd'), null);
  assert.equal(inside(cwd, ''), null);
  assert.equal(inside(cwd, 'a/b.txt'), at('a', 'b.txt'));
  assert.ok(underCanvas(cwd, at('.vesper', 'canvas', 'moon', 'index.html')));
  assert.ok(!underCanvas(cwd, at('.vesper', 'canvas')));
  assert.ok(!underCanvas(cwd, at('src', 'main.rs')));

  const dir = ['.vesper', 'canvas', 'moon'];
  mkdirSync(at(...dir, 'renders'), { recursive: true });
  mkdirSync(at('.vesper', 'canvas', 'moon.a'), { recursive: true });
  writeFileSync(at(...dir, 'style.css'), 'h1 { color: red }');
  writeFileSync(at(...dir, 'index.html'), '<h1>Moon</h1>');
  writeFileSync(at(...dir, 'style.proposal.css'), 'h1 { color: violet }');
  writeFileSync(at(...dir, 'BRIEF.md'), 'Calm, violet.');
  writeFileSync(at(...dir, 'renders', 'moon.png'), Buffer.from([137, 80, 78, 71]));
  writeFileSync(at('.vesper', 'canvas', 'moon.a', 'index.html'), '<!-- Violet night -->\n<h1>Moon</h1>');

  const canvas = canvasFiles(cwd, { path: '.vesper/canvas/moon/style.css' });
  assert.equal(canvas.folder, '.vesper/canvas/moon');
  assert.deepEqual(canvas.files.map(f => f.path), [
    '.vesper/canvas/moon/index.html', '.vesper/canvas/moon/style.css', '.vesper/canvas/moon/renders/moon.png',
  ], 'the page first, proposals and the brief apart');
  assert.ok(canvas.files[2].text.startsWith('data:image/png;base64,'));
  assert.deepEqual(canvas.proposals, [{ path: '.vesper/canvas/moon/style.css', text: 'h1 { color: violet }' }]);
  assert.equal(canvas.brief, 'Calm, violet.');
  assert.deepEqual(canvas.variants.map(v => [v.id, v.label, v.note]), [['a', 'A', 'Violet night']]);
  assert.equal(canvasFiles(cwd, { path: '.vesper/canvas/moon.a/index.html' }).folder, '.vesper/canvas/moon', 'a variant opens its canvas');
  assert.throws(() => canvasFiles(cwd, { path: 'src/nothing.txt' }), /canvas.not_found/);

  canvasWrite(cwd, { path: '.vesper/canvas/moon/style.css', text: 'h1 { color: blue }' });
  assert.equal(readFileSync(at(...dir, 'style.css'), 'utf8'), 'h1 { color: blue }');
  assert.throws(() => canvasWrite(cwd, { path: 'src/main.rs', text: 'x' }), /canvas.not_a_canvas/);
  assert.throws(() => canvasWrite(cwd, { path: '../outside.txt', text: 'x' }), /canvas.not_a_canvas/);
  canvasWrite(cwd, { path: '.vesper/canvas/moon/style.proposal.css', delete: true });
  assert.deepEqual(canvasFiles(cwd, { path: '.vesper/canvas/moon' }).proposals, []);

  // The scope lock and the lines an edit touches.
  assert.deepEqual(linesOfText('a\nb\nc\nd', 'b\nc'), { from: 2, to: 3 });
  assert.deepEqual(linesOfText('a\nb\nc\n', 'c\n'), { from: 3, to: 3 });
  assert.equal(linesOfText('a', 'z'), null);
  assert.deepEqual(canvasTurn(cwd, { think: false, lock: { path: '.vesper/canvas/moon/style.css', from: 1, to: 1 } }), { think: false, locked: true });
  assert.deepEqual(canvasTurn(cwd, {}), { think: true, locked: false });

  assert.equal(noteOf('/* Warm cream */\nbody {}'), 'Warm cream');
  assert.equal(noteOf('# Quiet line\n'), 'Quiet line');
  assert.equal(noteOf('body {}'), '');
  console.log('canvas ok');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

// A zero-size preview draws `data:,`: never an image, and an old one is cleaned from the history.
assert.equal(pictureOf('data:,'), null);
assert.equal(pictureOf('data:image/svg+xml;base64,' + 'A'.repeat(200)), null);
assert.deepEqual(pictureOf('data:image/jpeg;base64,' + 'A'.repeat(200)), { data: 'A'.repeat(200), mimeType: 'image/jpeg' });
const history = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }, { role: 'toolResult', content: [{ type: 'text', text: 'look' }, { type: 'image', data: '', mimeType: 'image/jpeg' }] }];
assert.equal(healedHistory(history.slice(0, 1)), null, 'untouched: no copy');
assert.deepEqual(healedHistory(history)!.messages[1].content[1], { type: 'text', text: '[an image that could not be read]' });
assert.equal(healedHistory([{ role: 'user', content: [{ type: 'image', data: 'AAAA', mimeType: 'image/svg+xml' }] }])?.fixed, 1, 'an SVG no model decodes');
assert.deepEqual(canvasReply({ to: 'gone' }), { late: true }, 'a second panel answering late is fine');

// Canvas mode: the list, the state the panel says, and the note told only on a change.
{
  const cwd = mkdtempSync(join(tmpdir(), 'canvas-mode-'));
  mkdirSync(join(cwd, '.vesper/canvas/hola.a'), { recursive: true });
  mkdirSync(join(cwd, '.vesper/canvas/hola'), { recursive: true });
  writeFileSync(join(cwd, '.vesper/canvas/hola/index.html'), '<p>hi</p>');
  assert.deepEqual(canvasList(cwd).canvases.map(c => [c.folder, c.files]), [['.vesper/canvas/hola', 1]], 'variants are not canvases');
  assert.equal(canvasState(cwd, { open: true, folder: '../etc' }).open, false, 'outside the canvases: closed');
  const open = canvasState(cwd, { open: true, folder: '.vesper/canvas/hola', file: '.vesper/canvas/hola/index.html', lines: { from: 1, to: 1 } });
  assert.equal(canvasNotice(cwd, open, null), '[vesper] canvas-on .vesper/canvas/hola/ (index.html) · viewing .vesper/canvas/hola/index.html:1-1 · ok');
  assert.equal(canvasNotice(cwd, open, { ...open }), null, 'already told');
  const { errors: _, ...toldBefore } = open;
  assert.equal(canvasNotice(cwd, open, toldBefore), null, 'a note from before errors were counted');
  const broken = canvasState(cwd, { open: true, folder: '.vesper/canvas/hola', errors: 2 });
  assert.match(canvasNotice(cwd, broken, open)!, /canvas-on .* · 2 console errors$/);
  assert.match(canvasNotice(cwd, open, broken)!, / · ok$/, 'fixed: said so');
  const closed = canvasState(cwd, { open: false, errors: 3 });
  assert.equal(closed.errors, 0);
  assert.equal(canvasNotice(cwd, closed, open), '[vesper] canvas-off');
  assert.equal(canvasNotice(cwd, closed, null), null, 'never open: nothing to say');
  const user = { role: 'user' }, note = { role: 'custom', customType: 'vesper-canvas' }, reply = { role: 'assistant' };
  assert.deepEqual(noticesFirst([user, note, reply, user]), [note, user, reply, user], 'the note leads its turn');
  assert.equal(noticesFirst([note, user, reply]), null, 'already first');
  assert.equal(noticesFirst([user, { role: 'custom', customType: 'other' }]), null, 'other notes stay');
  rmSync(cwd, { recursive: true, force: true });
}

// History: snapshots, a checkpoint, a restore; the person's edits told once.
{
  const cwd = mkdtempSync(join(tmpdir(), 'canvas-history-'));
  const root = join(cwd, '.vesper/canvas/web');
  const folder = '.vesper/canvas/web';
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'index.html'), 'v1');
  assert.equal(canvasRootOf(cwd, join(root, 'index.html')), root);
  assert.equal(canvasRootOf(cwd, join(cwd, '.vesper/canvas/web.a/x.html')), null, 'a variant is not a canvas');
  const first = snapshot(cwd, root, { by: 'you' })!;
  assert.equal(snapshot(cwd, root, { by: 'model' }), null, 'unchanged: not kept twice');
  writeFileSync(join(root, 'index.html'), 'v2');
  writeFileSync(join(root, 'app.js'), 'x');
  const second = snapshot(cwd, root, { by: 'model', message: 'make it red' })!;
  assert.equal(canvasCheckpoint(cwd, { folder, label: 'red' }).version.id, second.id, 'a checkpoint of an unchanged canvas names its newest version');
  assert.deepEqual(listVersions(root).map(v => [v.by, v.label ?? null]), [['you', null], ['model', 'red']]);
  assert.deepEqual(canvasFiles(cwd, { path: folder }).versions.map(v => v.id), [first.id, second.id], 'the panel gets the list');
  assert.deepEqual(canvasVersion(cwd, { folder, version: first.id }).files.map(f => f.text), ['v1']);
  canvasRestore(cwd, { folder, version: first.id });
  assert.equal(readFileSync(join(root, 'index.html'), 'utf8'), 'v1');
  assert.equal(existsSync(join(root, 'app.js')), false, 'a file the version did not have goes');
  assert.match(listVersions(root).at(-1)!.message!, /^back to /);
  assert.equal(listVersions(root).length, 3, 'the state before the restore was the newest version: not kept again');
  assert.throws(() => canvasVersion(cwd, { folder, version: '../../x' }), /canvas\.no_version/);
  assert.throws(() => canvasRestore(cwd, { folder: '../outside', version: first.id }), /canvas\.not_found/);
  canvasWrite(cwd, { path: `${folder}/index.html`, text: 'mine' });
  const state = canvasState(cwd, { open: true, folder });
  assert.match(canvasNotice(cwd, state, { ...state, edited: [] })!, /· edited by the person: index\.html · ok$/);
  rmSync(cwd, { recursive: true, force: true });
}

// Taking back the model's change to one file twice: the panel is offered a brief line for it.
{
  const cwd = mkdtempSync(join(tmpdir(), 'canvas-undone-'));
  const root = join(cwd, '.vesper/canvas/web');
  const folder = '.vesper/canvas/web';
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'style.css'), 'mine');
  const mine = snapshot(cwd, root, { by: 'you' })!;
  const modelChanges = (text: string) => { writeFileSync(join(root, 'style.css'), text); snapshot(cwd, root, { by: 'model' }); };
  modelChanges('model 1');
  assert.deepEqual(canvasRestore(cwd, { folder, version: mine.id }).keep, [], 'once is not a wish yet');
  modelChanges('model 2');
  assert.deepEqual(canvasRestore(cwd, { folder, version: mine.id }).keep, ['style.css'], 'twice: offer the brief line');
  modelChanges('model 3');
  assert.deepEqual(canvasRestore(cwd, { folder, version: mine.id }).keep, [], 'counted from zero again');
  rmSync(cwd, { recursive: true, force: true });
}

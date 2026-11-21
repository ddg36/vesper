import test from 'node:test';
import assert from 'node:assert/strict';
import { displayedEntries, normalizePath, parentOf, safeTarget, selectionFromClick } from './explorer.ts';

const folder = (name: string, size = 0, modified = 1) => ({
  name, path: name, kind: 'directory' as const, size, modified,
});
const file = (name: string, size: number, modified = 1) => ({
  name, path: name, kind: 'file' as const, size, modified,
});

test('normalize user paths and reject traversal', () => {
  assert.equal(normalizePath('models\\qwen'), 'models/qwen');
  assert.equal(normalizePath('/models/qwen/'), 'models/qwen');
  assert.equal(normalizePath(''), '');
  for (const input of ['../secret','models/../secret','models/./secret','C:\\Windows','models//qwen']) {
    assert.equal(normalizePath(input), null, input);
  }
  assert.equal(parentOf('models/qwen/model.gguf'), 'models/qwen');
  assert.equal(parentOf('models'), '');
});

test('sort respects directories first, numeric names, hidden and reverse', () => {
  const data = [file('file10.txt', 10, 30), file('.secret', 5, 2), folder('models'),
    file('file2.txt', 2, 10), folder('docs')];
  assert.deepEqual(displayedEntries(data, '', false, 'name', true).map(e => e.name),
    ['docs','models','file2.txt','file10.txt']);
  assert.deepEqual(displayedEntries(data, '', false, 'name', false).map(e => e.name),
    ['models','docs','file10.txt','file2.txt']);
  assert.equal(displayedEntries(data, 'secret', true, 'name', true).length, 1);
  assert.equal(displayedEntries(data, 'SECRET', false, 'name', true).length, 0);
  assert.deepEqual(displayedEntries(data, '', false, 'size', true).map(e => e.name),
    ['docs','models','file2.txt','file10.txt']);
});

test('multiselect toggles and shift selects contiguous range', () => {
  const order = ['a','b','c','d'];
  assert.deepEqual(selectionFromClick([], 'a', null, order, false, false), ['a']);
  assert.deepEqual(selectionFromClick(['a'], 'c', 'a', order, true, false), ['a','c']);
  assert.deepEqual(selectionFromClick(['a','c'], 'a', 'c', order, true, false), ['c']);
  assert.deepEqual(selectionFromClick(['a'], 'd', 'a', order, false, true), order);
  assert.deepEqual(selectionFromClick(['a'], 'c', 'a', order, true, true), ['a','b','c']);
});

test('drag destinations block dropping a folder into itself or its children', () => {
  const payload = { root:'home', paths:['models'], cut:true };
  assert.equal(safeTarget(payload, 'home', 'models'), false);
  assert.equal(safeTarget(payload, 'home', 'models/qwen'), false);
  assert.equal(safeTarget(payload, 'home', 'other'), true);
  assert.equal(safeTarget(payload, 'server', 'models'), true);
  assert.equal(safeTarget({ root:'home', paths:[], cut:true }, 'server',''), false);
});

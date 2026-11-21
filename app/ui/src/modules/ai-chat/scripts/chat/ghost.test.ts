// node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/ghost.test.ts
import assert from 'node:assert/strict';
import { finishedEdits } from './ghost.ts';

const tools = {
  a: { name: 'edit', args: { path: 'src/a.ts' }, status: 'done' },
  b: { name: 'write', args: { file_path: 'b.py' }, status: 'done' },
  c: { name: 'edit', args: { path: 'c.ts' }, status: 'running' },
  d: { name: 'edit', args: { path: 'd.ts' }, status: 'error' },
  e: { name: 'bash', args: { command: 'ls' }, status: 'done' },
  f: { name: 'edit', args: null, status: 'done' },
};
assert.deepEqual(finishedEdits(tools, new Set(['b'])), [{ id: 'a', path: 'src/a.ts' }]);
assert.deepEqual(finishedEdits(tools, new Set()).map(e => e.id), ['a', 'b']);
console.log('ghost ok');

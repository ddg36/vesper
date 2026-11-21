// node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/checkpoints.test.ts
import assert from 'node:assert/strict';
import { checkpointsOf, editedTurn, editedToolIds, reviewCheckpoints, momentOf, parseDiff, readableDiff, sideBySide, tally, toolCheckpoints } from './checkpoints.ts';

const cp = (id: string, at: number, label = 'msg') => ({ id, at, label });
const messages = [{ entryId: 'u1', timestamp: 10_000 }, { entryId: 'u2', timestamp: 50_000 }, { entryId: 'u3', timestamp: 90_000 }];

// Each message takes the checkpoint made just before it; one without (a failed snapshot) takes none.
const byMessage = checkpointsOf(messages, [cp('c1', 9_900), cp('c3', 89_950), cp('r', 60_000, 'before restoring a checkpoint')]);
assert.equal(byMessage.get('u1')?.id, 'c1');
assert.equal(byMessage.has('u2'), false, "a restore's snapshot is nobody's checkpoint");
assert.equal(byMessage.get('u3')?.id, 'c3');
// A checkpoint stamped a moment after its message still belongs to it, never to the next one too.
const late = checkpointsOf(messages, [cp('c1', 10_500)]);
assert.deepEqual([...late.keys()], ['u1']);
// Messages without an entry id (still being written) are skipped.
assert.equal(checkpointsOf([{ timestamp: 5 }], [cp('x', 1)]).size, 0);

assert.deepEqual(tally([{ status: 'A', path: 'n' }, { status: 'M', path: 'm' }, { status: 'M', path: 'k' }, { status: 'D', path: 'd' }]), { removed: 1, changed: 2, returned: 1 });
// A tool's own snapshot (one file) belongs to its tool call, never to a message.
const withTools = [cp('c1', 9_900), cp('t1', 20_000, 'tool call_7 src/app.ts'), cp('t2', 21_000, 'tool call_8 docs/my notes.md')];
assert.deepEqual([...checkpointsOf(messages, withTools).keys()], ['u1']);
assert.deepEqual(toolCheckpoints(withTools).get('call_8'), { checkpoint: withTools[2], path: 'docs/my notes.md' });
assert.equal(toolCheckpoints(withTools).size, 2);
// A diff for people: a line per file, hunks and lines kept, git's headers out.
const gitDiff = 'diff --git a/src/app.ts b/src/app.ts\nindex 1a2b..3c4d 100644\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-hello\n+hi\ndiff --git a/logo.png b/logo.png\nnew file mode 100644\nBinary files /dev/null and b/logo.png differ\n';
assert.equal(readableDiff(gitDiff), '── src/app.ts\n@@ -1 +1 @@\n-hello\n+hi\n── logo.png\n(binary file)');
// By file and hunk, in the backend's order; a hunk side by side (now | back).
const two = 'diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -1,3 +1,3 @@\n line 1\n-line 2 CHANGED\n+line 2\n line 3\n@@ -27,3 +27,3 @@\n line 27\n-line 28 CHANGED\n+line 28\n-extra\n line 29\ndiff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n';
const files = parseDiff(two);
assert.deepEqual(files.map(f => [f.path, f.hunks.length, f.binary]), [['f.txt', 2, false], ['logo.png', 0, true]]);
assert.deepEqual(sideBySide(files[0].hunks[1]), [
  { now: 'line 27', then: 'line 27', kind: 'same' },
  { now: 'line 28 CHANGED', then: 'line 28', kind: 'change' },
  { now: 'extra', then: undefined, kind: 'change' },
  { now: 'line 29', then: 'line 29', kind: 'same' },
]);
// The Time Machine's kinds.
assert.deepEqual([momentOf(cp('a', 1, 'fix the header')), momentOf(cp('b', 2, 'tool call_1 src/a.ts')), momentOf(cp('c', 3, 'before restoring a checkpoint'))],
  [{ kind: 'message', text: 'fix the header' }, { kind: 'tool', text: 'src/a.ts' }, { kind: 'restore', text: '' }]);
// A review looks at a turn that changed files, after the person's last message.
const tool = (name: string) => ({ role: 'assistant', content: [{ type: 'toolCall', name }] });
assert.equal(editedTurn([{ role: 'user', entryId: 'u1' }, tool('edit'), { role: 'user', entryId: 'u2' }, tool('read')]), null, 'the last turn only read');
assert.equal(editedTurn([{ role: 'user', entryId: 'u1' }, tool('read'), tool('write')]), 'u1');
assert.equal(editedTurn([tool('edit')]), null);
const call = (name: string, id: string) => ({ role: 'assistant', content: [{ type: 'toolCall', name, id }] });
const turn = [{ role: 'user' }, call('write', 'old'), { role: 'user' }, call('read', 'r'), call('edit', 'a'), call('write', 'b'), call('edit', 'c')];
assert.deepEqual(editedToolIds(turn), ['a', 'b', 'c']);
assert.deepEqual(editedToolIds([{ role: 'user' }, call('read', 'r'), call('bash', 'b')]), []);
assert.deepEqual(reviewCheckpoints(['a', 'b', 'c'], [cp('three', 3, 'tool c src/a.ts'), cp('two', 2, 'tool b src/b.ts'), cp('one', 1, 'tool a src/a.ts')]), ['one', 'two']);
console.log('checkpoints ok');

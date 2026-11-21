// node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/duel.test.ts
import assert from 'node:assert/strict';
import { isDuelFolder, queueDuel, stats, takeDuel } from './duel.ts';

queueDuel('c1', { text: 'go', provider: 'p', modelId: 'm' });
assert.equal(takeDuel('c1')?.modelId, 'm');
assert.equal(takeDuel('c1'), undefined, 'the first message goes once');
assert.ok(isDuelFolder('/home/a/.local/share/vesper/duels/ab12cd34-1790000000000/2/vesper'));
assert.ok(isDuelFolder('/data/duels/ab12cd34-1790000000000/1'));
assert.ok(!isDuelFolder('/home/a/projects/duels/notes'));
assert.ok(!isDuelFolder(null));
const diff = 'diff --git a/a.ts b/a.ts\nindex 1..2\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1,2 @@\n-one\n+ONE\n+two\ndiff --git a/b.ts b/b.ts\nnew file mode 100644\n--- /dev/null\n+++ b/b.ts\n@@ -0,0 +1 @@\n+fresh';
assert.deepEqual(stats(diff), { files: 2, added: 3, removed: 1 });
assert.deepEqual(stats(''), { files: 0, added: 0, removed: 0 });
console.log('duel ok');

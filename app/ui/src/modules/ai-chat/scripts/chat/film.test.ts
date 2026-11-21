// node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/film.test.ts
import assert from 'node:assert/strict';
import { filmHtml, frames, timeline } from './film.ts';

const messages = [
  { role: 'user', content: 'fix the footer', timestamp: 1000, entryId: 'u1' },
  { role: 'assistant', timestamp: 3000, content: [{ type: 'thinking', thinking: 'look first' }, { type: 'toolCall', id: 'c1', name: 'edit', arguments: { path: 'f.ts' } }] },
  { role: 'toolResult', toolCallId: 'c1', timestamp: 4000, content: [{ type: 'text', text: 'ok' }] },
  { role: 'assistant', timestamp: 60_000, content: [{ type: 'text', text: 'Done </script>' }] },
  { role: 'user', content: [{ type: 'text', text: 'thanks' }, { type: 'image' }], timestamp: 61_000, entryId: 'u2' },
  { role: 'assistant', timestamp: 61_500, content: 'bye' },
];
const list = frames(messages, new Map([['u1', 'diff --git a/f.ts b/f.ts\n-old\n+new'], ['u2', '  ']]));
assert.deepEqual(list.map(f => f.kind), ['user', 'thinking', 'tool', 'result', 'text', 'diff', 'user', 'text'], 'a turn ends on its diff; an empty diff shows nothing');
assert.equal(list[3].title, 'edit', 'a result is named after its call');
assert.equal(list[6].body, 'thanks\n[image]');
assert.deepEqual(timeline(list, 2500), [0, 2000, 2000, 3000, 5500, 5501, 6500, 7000], 'the 56 s pause plays as 2.5 s');

const html = filmHtml('My <chat>', list);
assert.ok(html.includes('<title>My &lt;chat&gt; · film</title>'));
assert.equal(html.match(/<\/script>/g)!.length, 2, 'a message cannot close the data script');
const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
new Function(script);
console.log('film ok');

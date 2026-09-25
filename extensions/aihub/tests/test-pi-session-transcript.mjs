import assert from 'node:assert/strict';
import { piSessionTranscript } from '../../../ui/modules/ai-chat/scripts/chat/pi-session-transcript.js';

const text = text => ({ type: 'text', text });
const msg = (id, parentId, role, content, extra = {}) => ({ id, parentId, type: 'message', message: { role, content, ...extra } });
const entries = [
  msg('u1', null, 'user', 'primero'),
  msg('a1', 'u1', 'assistant', [{ type: 'thinking', thinking: 'razón' },
    { type: 'toolCall', id: 'read-1', name: 'read', arguments: { path: '/tmp/a' } }]),
  msg('t1', 'a1', 'toolResult', [text('archivo'), { type: 'image', data: 'abc', mimeType: 'image/png' }],
    { toolCallId: 'read-1', toolName: 'read', isError: false }),
  msg('a2', 't1', 'assistant', [text('listo')]),
  msg('u2', 'a2', 'user', [text('otra'), { type: 'image', data: 'xyz', mimeType: 'image/png' }]),
  msg('other', 'u1', 'assistant', [text('rama descartada')]),
  { type: 'compaction', id: 'compact', parentId: 'u2', firstKeptEntryId: 'u2', summary: 'resumen',
    usage: { input: 100, output: 10, cacheRead: 20, cacheWrite: 0, cost: { total: 0.02 } } },
];
const rows = piSessionTranscript({
  entries, leafId: 'compact', sessionId: 's', sessionPath: '/test.jsonl',
  cacheNotices: [
    { entryId: 'a2', kind: 'cache-miss', missedTokens: 25000, missedCost: 0.12,
      idleMs: 360000, modelChanged: false },
    { entryId: 'compact', kind: 'compaction-cost', tokens: 130, cost: 0.02 },
  ],
});
assert.equal(rows.length, 5);
assert.equal(rows[0].content, 'primero', 'compaction must retain historical transcript');
assert.equal(rows[1]._piTurn.blocks[0].contenido, 'razón');
const tool = rows[1]._piTurn.blocks.find(b => b.tipo === 'tool');
assert.equal(tool.output, 'archivo');
assert.equal(tool.status, 'success');
assert.equal(tool.resultContent[1].type, 'image');
assert.equal(rows[2].content, 'listo', 'assistant after tool result stays separate');
assert.equal(rows[2]._piTurn.userEntryId, 'u1');
assert.match(rows[2]._piTurn.blocks.at(-1).contenido, /6 min inactivo/);
assert.deepEqual(rows[3]._imagenes, ['data:image/png;base64,xyz']);
assert.ok(!rows.some(r => r.content.includes('descartada')));
assert.equal(rows[4].content, 'resumen');
assert.equal(rows[4].role, 'compaction', 'summary must remain visible as a native Pi notice');
assert.match(rows[4]._piNotices[0].contenido, /130 tokens/);
assert.equal(piSessionTranscript({ entries, leafId: 'u1' }).length, 1);
assert.deepEqual(piSessionTranscript({ entries: [], leafId: null }), []);
console.log('PI_SESSION_TRANSCRIPT_OK');

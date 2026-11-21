// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/visualUI.test.ts
import assert from 'node:assert/strict';
import { parseVisualUI } from './visualUI.ts';
const spec = { version: 1, title: 'Weekly sales', description: 'Demo values', components: [
  { type: 'metric', label: 'Revenue', value: 'S/ 13,450', change: '+12%', trend: 'up' },
  { type: 'bar-chart', title: 'Daily sales', labelKey: 'day', valueKey: 'amount', data: [{ day: 'Mon', amount: 12 }, { day: 'Tue', amount: 15 }] },
  { type: 'table', columns: [{ key: 'name', label: 'Name' }, { key: 'count', label: 'Count', align: 'right' }], rows: [{ name: 'A', count: 2 }] },
  { type: 'progress', title: 'Goal', value: 60, max: 100 },
] };
const parsed = parseVisualUI(JSON.stringify(spec));
assert.ok(parsed); assert.equal(parsed?.components.length, 4);
assert.deepEqual((parsed?.components[1] as any).data, [{ label: 'Mon', value: 12 }, { label: 'Tue', value: 15 }]);
assert.equal((parsed?.components[2] as any).rows[0].count, 2);
assert.equal(parseVisualUI('{"version":2,"components":[]}'), null, 'rejects empty native pages');
const native = parseVisualUI(JSON.stringify({ version: 2, title: 'Chat landing', theme: 'forest', components: [
  { type: 'hero', title: 'Build in Chat', accent: 'Visually', actions: [], aside: [] },
  { type: 'section', id: 'features', title: 'Features', children: [{ type: 'stat', value: '42', label: 'Examples' }] },
] }));
assert.ok(native && native.version === 2, 'v2 renders independently of Canvas');
assert.equal(native.components[1].type, 'section');
assert.equal(parseVisualUI(JSON.stringify({ version: 1, components: [{ type: 'html', source: '<script>boom</script>' }] })), null, 'rejects arbitrary component types');
assert.equal(parseVisualUI(JSON.stringify({ version: 1, components: [{ type: 'bar-chart', title: 'Bad', labelKey: 'x', valueKey: 'y', data: [{ x: 'A', y: -1 }] }] })), null, 'rejects negative chart values');
assert.equal(parseVisualUI(JSON.stringify({ version: 1, components: [{ type: 'progress', title: 'Bad', value: 101, max: 100 }] })), null, 'rejects progress outside its range');
assert.equal(parseVisualUI(JSON.stringify({ version: 1, components: [{ type: 'metric', label: 'KPI', value: 1 }, { type: 'invalid' }] })), null, 'rejects unsupported components');
assert.equal(parseVisualUI('x'.repeat(32_001)), null, 'bounds payload size');
console.log('visual ui schema: ok');

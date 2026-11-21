// Run: node --experimental-strip-types pi-extension/visual-ui.test.ts
import assert from 'node:assert/strict';
import { installVisualUI, VISUAL_UI_INSTRUCTIONS } from './visual-ui.ts';
const handlers: Record<string, ((event: any) => any)[]> = {};
installVisualUI({ on: (name: string, fn: any) => (handlers[name] ??= []).push(fn) });
assert.equal(handlers.before_agent_start.length, 1);
const augment = handlers.before_agent_start[0];
const result = augment({ systemPrompt: 'Original instructions' });
assert.ok(result.systemPrompt.startsWith('Original instructions'));
assert.ok(result.systemPrompt.includes('```vesper-ui'));
assert.ok(result.systemPrompt.includes('bar-chart'));
assert.equal(VISUAL_UI_INSTRUCTIONS.includes('eval('), false);
assert.equal(augment({ systemPrompt: result.systemPrompt }), undefined, 'does not append duplicate instructions');
console.log('visual ui prompt: ok');

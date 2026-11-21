import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toolIconName } from './toolIcon.ts';

const source = readFileSync(new URL('./Icon.tsx', import.meta.url), 'utf8');
const tools = ['bash', 'read', 'write', 'edit', 'ls', 'grep', 'find', 'web.search', 'web.fetch'];
const icons = tools.map(toolIconName);
assert.equal(new Set(icons).size, tools.length, 'core tools must have distinct identities');
for (const icon of icons) {
  assert.match(source, new RegExp('^\\s*' + icon + ':', 'm'), `missing Basics icon: ${icon}`);
}
assert.equal(toolIconName('vesper_web_search'), toolIconName('web.search'));
assert.equal(toolIconName('vesper_codex_image_generate'), 'toolImage');
assert.equal(toolIconName('vesper_notes_update'), 'toolNote');
assert.equal(toolIconName('comfyui.queue'), 'toolImage');
assert.equal(toolIconName('unregistered-tool'), 'toolkit', 'unknown tools retain a visible fallback');
console.log('tool icon registry ok');

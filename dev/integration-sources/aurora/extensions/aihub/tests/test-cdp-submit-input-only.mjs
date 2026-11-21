import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');

assert.doesNotMatch(src,
  /sendCommand\([^\n]+['"]Input\.(?:insertText|dispatchMouseEvent|dispatchKeyEvent)['"]/,
  'delivery must not synthesize keyboard or pointer input through CDP');
assert.match(src, /p\.act\.submit\(input\)/,
  'submit must use the provider semantic action');
assert.match(src, /p\.act\.insertText\(input, esperado\)/,
  'text delivery must use the provider editor model');
assert.match(src, /asegurarChatgptEditorView\(target\)/,
  'ChatGPT must capture its ProseMirror EditorView before writing');
assert.match(src, /__auroraPreserveFocus/,
  'provider actions must run under the focus-preservation contract');
assert.match(src, /submit_requires_provider_action/);
assert.match(src, /text_requires_provider_model/);
console.log('CDP_PROVIDER_MODEL_NO_FOCUS_OK');

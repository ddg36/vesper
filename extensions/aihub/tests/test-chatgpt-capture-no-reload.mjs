import assert from 'node:assert/strict';
import fs from 'node:fs';

const cdp = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const manifest = JSON.parse(fs.readFileSync('extensions/aihub/manifest.json', 'utf8'));

const start = cdp.indexOf('async function asegurarChatgptEditorView');
const end = cdp.indexOf('// Las ops se resuelven', start);
const capture = cdp.slice(start, end);
assert.ok(start >= 0 && end > start);
assert.doesNotMatch(capture, /Page\.reload|location\.reload|\.reload\(/,
  'capturar EditorView nunca debe recargar ChatGPT');
assert.match(capture, /needsManualReload:\s*true/,
  'un documento antiguo debe fallar explícitamente sin navegar');

const entry = manifest.content_scripts.find(item =>
  item.js?.includes('content-scripts/relay/providers/relay-chatgpt-capture.js'));
assert.ok(entry, 'falta el preload de captura de ChatGPT');
assert.equal(entry.run_at, 'document_start');
assert.equal(entry.world, 'MAIN');
assert.equal(entry.all_frames, true);

console.log('CHATGPT_CAPTURE_NO_RELOAD_OK');

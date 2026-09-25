import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const start = source.indexOf('chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {');
const end = source.indexOf('\nchrome.runtime.onStartup.addListener', start);
const responses = [];
const listeners = [];
let finishSave;
const saved = new Promise(resolve => { finishSave = resolve; });
vm.runInNewContext(source.slice(start, end), {
  chrome: { runtime: { onMessage: { addListener: fn => listeners.push(fn) } } },
  _armExplicitReload: () => saved,
});
assert.equal((source.match(/chrome\.runtime\.onMessage\.addListener\(/g) || []).length, listeners.length,
  'reload must not have competing message listeners');
assert.equal(listeners[0]({ type: 'VESPER_ARM_EXPLICIT_RELOAD' }, {}, value => responses.push(value)), true);
assert.equal(responses.length, 0, 'no unknown-message response while the database write is pending');
finishSave();
await saved;
await Promise.resolve();
assert.deepEqual(JSON.parse(JSON.stringify(responses)), [{ ok: true }]);
console.log('RELOAD_MESSAGE_RESPONSE_RACE_OK');

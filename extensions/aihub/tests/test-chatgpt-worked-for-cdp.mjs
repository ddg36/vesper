import assert from 'node:assert/strict';
import fs from 'node:fs';

const deliver = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const relay = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8');
const snapshotStart = deliver.indexOf('tool_snapshot: () => `(async () => {');
const replayStart = deliver.indexOf('search_tool_last: () => `(async () => {');
assert.ok(snapshotStart >= 0);
assert.ok(replayStart >= 0);
const snapshot = deliver.slice(snapshotStart, replayStart);
const replay = deliver.slice(replayStart, deliver.indexOf('// Sólo despierta el frame', replayStart));
assert.match(snapshot, /String\(scope\.innerText \|\| ''\)/,
  'ChatGPT automatic capture must read the visible turn');
assert.match(snapshot, /const answerScope = p\.id === 'chatgpt'/,
  'ChatGPT capture must isolate the final assistant answer');
assert.match(snapshot, /preScanRoot\?\.querySelectorAll\?\.\('pre'\)/,
  'all code blocks from the final assistant answer must be collected');
assert.match(snapshot, /const preScanRoot = p\.id === 'chatgpt' \? scope : \(answerScope \|\| scope\);/,
  'ChatGPT must scan the whole turn (siblings included) for code blocks, other providers keep the narrower scope');
assert.match(snapshot, /readConfiguredCodeBlock\?\.\(\s*answerScope \|\| scope, p\.codeBlock/,
  'the single-block fallback must not read collapsed reasoning');
assert.match(snapshot, /p\.id !== 'chatgpt' && !\(pre\.getClientRects\?\.\(\)\.length > 0\)/,
  'a parked ChatGPT pane must not discard its final answer code blocks');
assert.match(replay, /const answerScope = provider\.id === 'chatgpt'/,
  'manual replay must also isolate the final assistant answer');
assert.doesNotMatch(snapshot, /button\.click\(|aria-expanded|openedReasoning/,
  'automatic capture must never mutate collapsed UI');
assert.doesNotMatch(replay, /button\.click\(|aria-expanded|openedReasoning/,
  'manual replay must also avoid UI mutation');
assert.doesNotMatch(relay, /expandirRazonamiento\(turn\)/,
  'semantic reads must be pure and not mutate UI');
console.log('CHATGPT_VISIBLE_TOOL_CAPTURE_OK');

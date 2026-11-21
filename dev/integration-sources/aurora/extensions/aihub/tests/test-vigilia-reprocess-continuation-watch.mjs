import assert from 'node:assert/strict';
import fs from 'node:fs';

const background = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');

assert.match(background,
  /async function _vigiliaArmReplayContinuation[\s\S]*activation:\s*'generation_start'[\s\S]*baselineCaptured:\s*true/,
  'manual replay must arm a trigger-scoped CDP continuation from the current snapshot');

const replayBranch = background.slice(
  background.indexOf("if (_vigiliaTipo === 'VIGILIA_REPROCESAR_CDP')"),
  background.indexOf("if (_vigiliaTipo === 'VIGILIA_EJECUTAR')"),
);

const validRequest = replayBranch.indexOf('const requestId = `replay-${Date.now()');
const validArm = replayBranch.indexOf(
  'await _vigiliaArmReplayContinuation(owner, sender, snapshot, requestId);',
  validRequest,
);
const execute = replayBranch.indexOf('const result = await _vigiliaExecuteRequest(request, sender', validArm);
assert.ok(validRequest >= 0 && validArm > validRequest && execute > validArm,
  'valid replay must arm the continuation watcher before executing and delivering its result');

const invalidRequest = replayBranch.indexOf('const requestId = `replay-invalid-');
const invalidArm = replayBranch.indexOf(
  'await _vigiliaArmReplayContinuation(owner, sender, snapshot, requestId);',
  invalidRequest,
);
const invalidDelivery = replayBranch.indexOf('AuroraCdpDeliver.deliverFeedback(feedbackTarget)', invalidArm);
assert.ok(invalidRequest >= 0 && invalidArm > invalidRequest && invalidDelivery > invalidArm,
  'invalid replay must watch for the corrected tool before sending repair feedback');

assert.match(background,
  /async function _vigiliaArmReplayContinuation[\s\S]*persistent:\s*false/,
  'manual replay continuation must remain cycle-scoped, not an idle permanent poll');

console.log('VIGILIA_REPROCESS_CONTINUATION_WATCH_OK');

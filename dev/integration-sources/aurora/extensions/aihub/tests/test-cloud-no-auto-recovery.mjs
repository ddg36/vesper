import assert from 'node:assert/strict';
import fs from 'node:fs';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const cloud = fs.readFileSync('ui/modules/ai-chat/scripts/chat/cloud.js', 'utf8');
const bridge = fs.readFileSync('extensions/aihub/aurora-bridge.js', 'utf8');

const recoveryStart = background.indexOf('async function _auroraRecoverPersistentSupervision');
const recoveryEnd = background.indexOf('chrome.runtime.onMessage.addListener', recoveryStart);
const recovery = background.slice(recoveryStart, recoveryEnd);

assert.match(cloud, /turn\.status !== 'awaiting_answer'/, 'Cloud mount sólo puede cosechar awaiting_answer');
assert.match(cloud, /manual_replay_required/, 'los estados con tools requieren replay manual');
assert.match(recovery, /_vigiliaLoadAutoContinue[\s\S]*config\?\.enabled === true[\s\S]*return \{ watchers, clouds: 0, autoContinue: active\.length \}/,
  'recovery de boot sólo puede rearmar el loop >> autorizado y nunca runs Cloud ordinarios');
assert.doesNotMatch(recovery, /_vigiliaStartCdpWatch\(/, 'un restart no debe volver a adjuntar CDP sin un ciclo nuevo');
assert.doesNotMatch(recovery, /void _auroraRecoverCloudRun\(record\)/, 'no debe reanudar records Cloud al boot');
assert.match(background, /if \(record\?\.manual !== true\) return false/, 'recovery Cloud debe exigir autorización manual');
assert.match(background, /cloud_recovery_blocked_after_reload/, 'el run histórico debe quedar registrado como bloqueado');
assert.match(background, /if \(recovered\?\.resumeState\?\.submitted === true\)/, 'debe existir la guarda en soloLeer');
assert.match(background, /reason: 'manual_replay_required'/, 'soloLeer no debe reanudar feedback histórico');
assert.match(bridge, /__auroraOutboxReplay: true/, 'el outbox sólo reinyecta UI, no autoriza ejecución del proveedor');

console.log('CLOUD_NO_AUTO_RECOVERY_OK');

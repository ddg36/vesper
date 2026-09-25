import assert from 'node:assert/strict';
import fs from 'node:fs';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const api = fs.readFileSync('ui/modules/aurora/scripts/orchestrator.js', 'utf8');
const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const bridge = fs.readFileSync('ui/components/shared/ext-bridge.js', 'utf8');

assert.match(background, /importScripts\('background\/control-auto-cycle\.js'\)/);
assert.match(background, /VESPER_LYRIA_RUN_NEXT_STEP/);
assert.match(background, /VesperLyriaAutoCycle\.runNext/);
assert.match(background, /_vesperControlWriteAuthorization\(context\)/);
assert.match(api, /export async function ejecutarSiguienteStep/);
assert.match(api, /VESPER_LYRIA_RUN_NEXT_STEP/);
assert.match(api, /stepId: options\.stepId/, 'cliente Lyria permite elegir un Step concreto');
assert.match(background, /stepId: msg\.stepId/, 'bridge reenvía el Step solicitado al auto-cycle');
assert.match(view, /Ejecutar ahora/, 'cada Step pendiente puede ejecutarse directamente');
assert.match(view, /runStep=\$\{runNextStep\}/, 'MissionSteps reutiliza el mismo runner de Missions');
assert.match(view, /ejecutarSiguienteStep\(mission\.id, \{ stepId: step\?\.id \}\)/, 'runner opcional conserva la ruta normal y acepta stepId');
assert.match(view, /Ejecutar siguiente step/);
assert.match(view, /ejecutarSiguienteStep/);
assert.match(view, /async function runMission\(mission\)/, 'Missions puede ejecutar todos los steps pendientes');
assert.match(view, /for \(let index = 0; index < pending\.length; index \+= 1\)/, 'run-all usa el snapshot estable de pendientes al inicio');
assert.match(view, /await ejecutarSiguienteStep\(mission\.id\)/, 'run-all reutiliza el ciclo Lyria existente');
assert.match(view, /Detener después del step actual/, 'run-all ofrece parada cooperativa entre steps');
assert.match(view, /runAllStopRef\.current === mission\.id/, 'la parada no interrumpe el step ya iniciado');
assert.match(view, /runAllProgress\.completed/, 'la UI muestra progreso del run-all sin depender de polling temporal');
assert.match(view, /async function runMissionFromStep\(mission, startStep\)/, 'Missions puede ejecutar el tramo restante desde un Step concreto');
assert.match(view, /\.slice\(startIndex\)[\s\S]{0,160}\.filter\(step => \['todo', 'assigned'\]\.includes\(step\.status\)\)/, 'Ejecutar desde aquí toma sólo pendientes desde la posición elegida');
assert.match(view, /ejecutarSiguienteStep\(mission\.id, \{ stepId: pending\[index\]\.id \}\)/, 'cada Step del tramo se fija por id para no volver a pendientes anteriores');
assert.match(view, /Ejecutar desde aquí/, 'cada Step pendiente expone la ejecución del tramo restante');
assert.match(view, /runFromStep=\$\{runMissionFromStep\}/, 'MissionSteps recibe el runner de tramo desde Missions');
assert.match(view, /busy\.startsWith\(`auto-from:\$\{mission\.id\}:`\)/, 'la parada cooperativa también cubre Ejecutar desde aquí');
assert.match(bridge, /export function bgRequest\(payload, timeoutMs = 20000\)/);
assert.match(api, /bgRequest\([\s\S]*VESPER_LYRIA_RUN_NEXT_STEP[\s\S]*12 \* 60 \* 1000/);

console.log('CONTROL_CENTER_LYRIA_AUTO_UI_OK');

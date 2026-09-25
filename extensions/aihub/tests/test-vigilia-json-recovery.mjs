import assert from 'node:assert/strict';
import fs from 'node:fs';

const validator = fs.readFileSync('extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const cdp = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');

assert.match(validator, /const TOOL_FIX_JSON = 'vesper_tool_fix_json';/,
  'el parser debe conocer el envelope explícito de recuperación');
assert.match(validator, /repararEnvelope\(valor, bruto\)/,
  'el parser debe revalidar el payload anidado');
assert.match(validator, /cannot wrap itself/,
  'la recuperación recursiva debe estar bloqueada');
assert.match(background, /function _vigiliaJsonRepairFeedback\(hallazgo = \{\}, contexto = \{\}\)/,
  'background debe construir feedback reparable');
assert.match(background, /_vigiliaJsonRepairFeedback\(hallazgo, snapshot\)/,
  'el supervisor debe usar el feedback reparable');
assert.match(background, /function _vigiliaUnwrapFixJson\(hallazgo = \{\}\)/,
  'background debe desempaquetar el envelope para iframes con parser antiguo');
assert.match(background, /const ejecutable = _vigiliaUnwrapFixJson\(hallazgo\)/,
  'la ejecución debe usar el payload desempaquetado y revalidado');
assert.match(background, /envelope\.tool !== 'vesper_tool_fix_json'/,
  'solo se debe anunciar reparación cuando existe un envelope válido');
assert.match(background, /\.\.\._vigiliaCdpTarget\(owner\), text: feedback, requestId: invalidId/,
  'la reparación debe entregarse al mismo target CDP del pane de origen');
assert.match(cdp, /tool_snapshot\s*:/,
  'el snapshot CDP debe seguir siendo la autoridad del parser');

console.log('VIGILIA_JSON_RECOVERY_OK');

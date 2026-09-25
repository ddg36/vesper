import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync('extensions/aihub/content-scripts/vigilia/arranque.js', 'utf8');
const client = fs.readFileSync('extensions/aihub/content-scripts/vigilia/pi/cliente.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');

assert.doesNotMatch(source, /document_bootstrap/,
  'loading the provider page must not arm a CDP watcher');
assert.doesNotMatch(source, /VESPER_PROVIDER_GENERATION/,
  'automatic capture must not depend on an uninstalled lifecycle relay');
assert.match(source, /document\.addEventListener\('keydown', alIntentoEnvio, true\)/);
assert.match(source, /document\.addEventListener\('click', alIntentoEnvio, true\)/);
assert.match(source, /document\.addEventListener\('submit', alIntentoEnvio, true\)/);
assert.match(source, /evento\.key !== 'Enter' \|\| evento\.shiftKey \|\| evento\.isComposing/,
  'ordinary composer typing must not arm a generation');
assert.match(source, /evento\?\.isTrusted !== true/,
  'synthetic DOM events must not arm a generation');
assert.match(source, /const baseline = baselineAntesDeSubmit\(\)/,
  'the pre-submit assistant baseline must be captured before provider mutation');
assert.match(source, /baselineCaptured: baseline\?\.captured === true/,
  'the watcher must know that its baseline predates the submit');
assert.match(source, /void activarCicloTrasSubmit\(motivo, baseline\)/,
  'trusted submit should arm CDP immediately instead of waiting for DOM polling');
assert.doesNotMatch(source, /confirmarGeneracion/,
  'generation confirmation belongs to the CDP monitor, not the page DOM trigger');
assert.match(client, /baselineCaptured: ciclo\.baselineCaptured === true/);
assert.match(background, /generatingTrueReads >= 2\) generationSeen = true/,
  'background must confirm generating/Stop twice through CDP');
assert.doesNotMatch(source, /MutationObserver/,
  'submit trigger should not install an idle DOM watcher');
console.log('VIGILIA_SUBMIT_TRIGGER_OK');

import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync('ui/modules/ai-chat/scripts/chat/cloud.js', 'utf8');

assert.match(source, /const CLOUD_ITERATION_TIMEOUT_MS = 120000;/,
  'AI Chat Cloud debe permitir respuestas lentas de Gemini hasta 120 segundos');
assert.match(source, /timeoutMs: CLOUD_ITERATION_TIMEOUT_MS,[\s\S]*arranqueMs: 45000,/,
  'el supervisor CDP debe recibir el mismo límite y una ventana de arranque suficiente');
assert.match(source, /\}\)\.catch\(\(\) => null\), CLOUD_ITERATION_TIMEOUT_MS, 'cloud_iteration_timeout'/,
  'el timeout exterior debe estar alineado con el timeout CDP por iteración');
assert.match(source, /stopCloudCdp\(aiId, url, paneId, externalTabId\)/,
  'al vencer el límite se debe detener únicamente el pane que inició la iteración');
assert.doesNotMatch(source, /const CLOUD_ITERATION_TIMEOUT_MS = 45000;/,
  'no debe volver el límite prematuro de 45 segundos');

console.log('CLOUD_ITERATION_TIMEOUT_OK');

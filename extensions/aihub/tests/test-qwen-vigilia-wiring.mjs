import assert from 'node:assert/strict';
import fs from 'node:fs';

const manifest = JSON.parse(fs.readFileSync('extensions/aihub/manifest.json', 'utf8'));
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
const qwenDriver = fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/proveedores/qwen.js', 'utf8',
);
const qwenRelay = fs.readFileSync(
  'extensions/aihub/content-scripts/relay/providers/relay-qwen.js', 'utf8',
);

const scripts = manifest.content_scripts || [];
const mainVigilia = scripts.find(entry =>
  entry.world === 'MAIN'
  && Array.isArray(entry.js)
  && entry.js.includes('content-scripts/vigilia/arranque-main.js'));
assert.ok(mainVigilia, 'debe existir el stack MAIN de Vigilia');
assert.ok(mainVigilia.matches.includes('*://chat.qwen.ai/*'),
  'Qwen debe activar Vigilia MAIN');
assert.ok(mainVigilia.js.includes('content-scripts/vigilia/dom/proveedores/qwen.js'),
  'Vigilia MAIN debe cargar el driver Qwen');
const qwenLifecycle = scripts.find(entry =>
  entry.world === 'MAIN'
  && Array.isArray(entry.matches)
  && entry.matches.includes('*://chat.qwen.ai/*')
  && Array.isArray(entry.js)
  && entry.js.includes('content-scripts/relay/provider-lifecycle.js'));
assert.ok(qwenLifecycle,
  'Qwen debe cargar provider-lifecycle para ejecutar providerErrorRetry en vivo');

const isolatedVigilia = scripts.find(entry =>
  entry.world === 'ISOLATED'
  && Array.isArray(entry.js)
  && entry.js.includes('content-scripts/vigilia/arranque-isolated.js'));
assert.ok(isolatedVigilia, 'debe existir el stack ISOLATED de Vigilia');
assert.ok(isolatedVigilia.matches.includes('*://chat.qwen.ai/*'),
  'Qwen debe activar el puente ISOLATED de Vigilia');

assert.match(qwenDriver, /id:\s*'qwen'/);
assert.match(qwenDriver, /chat\\\.qwen\\\.ai/,
  'el driver debe aplicar sólo al host de Qwen');
assert.match(qwenDriver, /getAssistantTurns/);
assert.match(qwenDriver, /readAssistant/);
assert.match(qwenDriver, /getInput/);
assert.match(qwenDriver, /insertText/);
assert.match(qwenRelay, /id:\s*'qwen',\s*version:\s*10/,
  'el relay Qwen esperado por reinyección debe ser v10');
assert.match(qwenRelay, /getProviderError\(\)/,
  'Qwen debe detectar el error de backend ocupado');
assert.match(qwenRelay, /retryLastTurn\(expected\s*=\s*null\)/,
  'Qwen debe poder pulsar Retry sólo sobre el error detectado');
assert.match(qwenRelay, /providerErrorRetry:[\s\S]*delaysMs:[\s\S]*5000/,
  'Qwen debe reintentar el error de alta demanda cada 5 segundos');
assert.match(qwenRelay, /QWEN_CODE_BLOCK[\s\S]*kind:\s*'monaco'/,
  'Qwen debe conservar lectura de bloques Monaco');
assert.match(qwenRelay, /kind:\s*'selector',\s*selector:\s*'pre code, pre'/,
  'Qwen debe detectar también los bloques Markdown/DOM nuevos');
assert.match(qwenRelay, /readInputText/,
  'Qwen debe exponer lectura semántica del composer para la entrega CDP');
assert.match(qwenRelay, /button\[aria-label="Send" i\]/,
  'Qwen debe localizar Send por su etiqueta accesible confirmada en vivo');
assert.match(qwenRelay, /button\[aria-label\*="Stop" i\]/,
  'Qwen debe localizar Stop por su etiqueta accesible confirmada en vivo');
assert.match(qwenRelay, /authoritativeStop:\s*true/,
  'Stop confirmado debe ser señal autoritativa de generación/submission');

assert.match(reinjector, /'chat\.qwen\.ai':\s*10/,
  'el reinjector debe esperar relay Qwen v10');
assert.match(reinjector, /VIGILIA_HOSTS[\s\S]*'chat\.qwen\.ai'/,
  'Qwen debe estar entre los hosts agentic de Vigilia');
assert.match(reinjector,
  /'chat\.qwen\.ai':\s*'content-scripts\/vigilia\/dom\/proveedores\/qwen\.js'/,
  'la reinyección dinámica debe saber restaurar el driver Qwen');
assert.match(reinjector, /ensureVigiliaFoundationMain/,
  'la reinyección debe restaurar también la fundación MAIN de Vigilia');
assert.match(reinjector, /PROVIDER_LIFECYCLE_HOSTS[\s\S]*chat\.qwen\.ai/,
  'la reinyección dinámica debe restaurar provider-lifecycle para Qwen');

console.log('QWEN_VIGILIA_WIRING_OK');

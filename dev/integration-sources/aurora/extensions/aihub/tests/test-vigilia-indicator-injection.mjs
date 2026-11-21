import assert from 'node:assert/strict';
import fs from 'node:fs';

const manifest = fs.readFileSync('extensions/aihub/manifest.json', 'utf8');
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
const indicator = fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/progreso-isolated.js', 'utf8');
const bridge = fs.readFileSync('extensions/aihub/aurora-bridge.js', 'utf8');
const manager = fs.readFileSync('ui/components/themes/manager.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');

const path = 'content-scripts/vigilia/puente/progreso-isolated.js';
assert.match(manifest, new RegExp(path.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')),
  'el manifest debe declarar el control visual fusionado de Vigilia (turno + resultado de tool)');
assert.match(reinjector, new RegExp(path.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')),
  'el reinjector debe restaurar el control visual en tabs ya abiertas');
assert.match(reinjector, /progressBuild[\s\S]{0,900}progressOutdated/,
  'el reinjector debe reemplazar una versión vieja del flotante, no validar sólo el puente');
assert.match(indicator, /AURORA_VIGILIA_INDICATOR_STATE/,
  'el control debe recibir el estado de "turno capturado" desde background');
assert.match(indicator, /AURORA_AGENTIC_PROGRESS/,
  'el mismo control debe recibir las fases de la tool (antes una tarjeta separada)');
assert.doesNotMatch(indicator, /dataset\.auroraVigiliaActive|new\s+MutationObserver/,
  'el control no debe depender de mutaciones DOM compartidas con el proveedor');
assert.match(indicator, /aria-label="Stop this turn"/,
  'el control visible debe exponer Stop por turno');
assert.match(indicator, /AURORA_VIGILIA_STOP_TURN_REQUEST/,
  'Stop visual debe solicitar cancelación efímera del turno actual');
// A diferencia del viejo actuando-isolated.js (que prohibía cualquier loop),
// acá SÍ hay animaciones continuas a propósito (fases que pueden durar lo
// que tarde la tool) -- pero tienen que respetar prefers-reduced-motion, no
// correr sueltas.
assert.match(indicator, /@media\s*\(prefers-reduced-motion:\s*no-preference\)/,
  'las animaciones de fase deben estar detrás de prefers-reduced-motion');
assert.doesNotMatch(indicator, /AudioContext|getAnimations\(|requestAnimationFrame\(/,
  'el control no debe introducir audio, escaneo de animaciones ni rAF');
assert.match(background, /type:\s*'AURORA_VIGILIA_INDICATOR_STATE'[\s\S]{0,900}chrome\.tabs\.sendMessage\(tabId, full, \{ frameId \}\)/,
  'background debe dirigir el control visual al frame exacto de la página');
assert.match(background, /if \(channelId\) \{\s*try \{ chrome\.runtime\.sendMessage\(full\)/,
  'con channelId (iframe de panel) el estado se difunde por runtime, no sólo dirigido a un tabId');
assert.match(indicator, /canal !== miChannelId\(\)/,
  'progreso-isolated filtra la difusión por channelId: sólo pinta el panel que corresponde');
assert.match(background, /_vigiliaSetPageIndicator\(owner, 'watch'/,
  'el watch CDP debe encender el control visual por página');
assert.match(background, /_vigiliaSetPageIndicator\(owner, 'debug'/,
  'la ejecución de tool debe actualizar el estado visual sin crear otro runtime');
assert.match(bridge, /let _auroraThemeTokens = null/,
  'el bridge debe recordar el último tema recibido');
assert.match(manager, /type: 'AURORA_THEME_CHANGED'/,
  'el cambio de accent debe emitir un trigger explícito');
assert.match(background, /theme: _currentAuroraThemeTokens\(\)/,
  'el indicador debe recibir el accent vigente');

console.log('VIGILIA_INDICATOR_INJECTION_OK');

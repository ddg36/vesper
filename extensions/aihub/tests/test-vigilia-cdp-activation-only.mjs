import assert from 'node:assert/strict';
import fs from 'node:fs';

const bg = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const cdp = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const client = fs.readFileSync('extensions/aihub/content-scripts/vigilia/pi/cliente.js', 'utf8');

assert.match(client, /activation:\s*'generation_start'/,
  'Vigilia debe declarar que el watch nace de un ciclo nuevo');
assert.match(client, /persistent:\s*false/,
  'el watcher debe existir sólo durante el ciclo actual y no rehidratarse en idle');
assert.match(bg, /activation === 'generation_start'/,
  'background debe rechazar activaciones sin borde de generación');
const heartbeatStart = bg.indexOf("if (msg.type === 'VESPER_ENDPOINT_HEARTBEAT'");
const heartbeatBlock = bg.slice(heartbeatStart, heartbeatStart + 900);
assert.ok(heartbeatStart >= 0, 'debe existir el handler de heartbeat');
assert.doesNotMatch(heartbeatBlock, /_vigiliaEnsureEndpointWatch\(/,
  'heartbeat no debe abrir CDP');
assert.doesNotMatch(bg, /\.then\(\(\) => _vigiliaPromoteRegisteredEndpointsWithRetry\(/,
  'no debe quedar promoción automática de endpoints');
assert.match(bg, /debug_watch_indicator/,
  'el watcher debe publicar su estado visual');
assert.match(bg, /debug_watch_indicator_clear/,
  'el watcher debe limpiar su estado visual');
// El marco 'watch' (captura) y 'debug' (tool corriendo) comparten un solo
// nodo #vesper-debug-frame; el kind decide la variante (SLOW) y el color.
assert.match(cdp, /INDICATOR_FRAME_ID = 'vesper-debug-frame'/,
  'debe existir el marco DOM de "Vesper está en esta pestaña"');
assert.match(cdp, /kind === 'watch'/,
  'la captura y la ejecución de tool son variantes del mismo marco');
const indicatorStart = cdp.indexOf('function indicatorColor');
const indicatorSource = cdp.slice(indicatorStart, indicatorStart + 400)
  + cdp.slice(cdp.indexOf('function indicatorFrameExpression'), cdp.indexOf('function indicatorFrameExpression') + 2400);
assert.match(indicatorSource, /payload\?\.theme\?\.accent/,
  'el borde debe usar el accent recibido desde Settings');
assert.match(indicatorSource, /'#a78bfa'/,
  'el indicador debe conservar un fallback visible cuando Settings aún no llegó');
assert.doesNotMatch(indicatorSource, /vesper_theme_accent_missing/,
  'la ausencia transitoria de Settings no debe apagar el indicador');
assert.doesNotMatch(indicatorSource, /#00e5cc|#00ff88|#a855f7|#ec4899|#06b6d4/,
  'el borde CDP no debe hardcodear la paleta');
assert.match(bg, /THEME_TOKENS_LOCAL/,
  'el background debe tener una clave persistente para el tema');
assert.match(bg, /_saveVesperThemeTokens\(tokens\)/,
  'el cambio de Settings debe guardarse');
assert.match(bg, /theme: _currentVesperThemeTokens\(\)/,
  'cada indicador debe recibir el color recordado');
assert.match(cdp, /let el = document\.getElementById\(ID\);\s*\n\s*if \(!el\) \{/,
  'un indicador ya existente se reusa (re-pinta el estilo), no se recrea el nodo');
assert.match(cdp, /el\.style\.cssText = 'position:fixed;inset:0[\s\S]{0,240}border:\$\{width\}px solid ' \+ COL/,
  'el color del borde se reescribe con el accent vigente en cada llamada');
assert.match(bg, /_vigiliaRefreshThemeIndicators\(\)/,
  'el background debe refrescar los indicadores activos al cambiar el tema');
assert.match(cdp, /Number\.isInteger\(locator\?\.tabId\)/,
  'una tab real debe ser el locator inequívoco');
assert.doesNotMatch(bg, /_vigiliaStartCdpWatch\(\{[\s\S]{0,500}background_recovery/,
  'un reinicio del worker no debe reabrir watchers CDP históricos');
assert.match(bg, /VesperCdpDeliver\?\.soltar\?\./,
  'al terminar el watcher se debe liberar CDP inmediatamente');

console.log('VIGILIA_CDP_ACTIVATION_ONLY_OK');

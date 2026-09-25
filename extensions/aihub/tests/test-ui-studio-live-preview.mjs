import assert from 'node:assert/strict';
import fs from 'node:fs';

const tool = fs.readFileSync('src/tools/ui_studio.py', 'utf8');
const live = fs.readFileSync('ui/lab-components/deml/style-builder/view/live-code.js', 'utf8');
const labs = fs.readFileSync('ui/modules/labs/view/labs.js', 'utf8');
const app = fs.readFileSync('ui/labs/apps/style-builder/app.js', 'utf8');
const studio = fs.readFileSync('ui/lab-components/deml/style-builder/view/style-builder.js', 'utf8');
const directHost = fs.readFileSync('extensions/aihub/content-scripts/lab-preview-host.js', 'utf8');
const vesperBridge = fs.readFileSync('extensions/aihub/vesper-bridge.js', 'utf8');

assert.match(tool, /"action": "capture_preview"[\s\S]{0,220}"mount": False/,
  'preview=true nunca debe montar o navegar UI Studio');
assert.match(live, /live-preview-capture-frame/,
  'las páginas HTML visibles deben publicar geometría capturable');
assert.match(live, /ref=\$\{pagePreviewRef\}/,
  'el iframe srcdoc real de página debe ser el objetivo de captura');
assert.match(labs, /data\?\.event === 'live-preview-frame' \|\| data\?\.event === 'live-preview-capture-frame'/,
  'Labs debe registrar componentes y páginas para captura');
assert.match(labs, /if \(data\.event === 'live-preview-frame'\)[\s\S]{0,180}VESPER_LAB_PREVIEW_FRAME/,
  'sólo componentes deben crear el renderer externo');
assert.match(app, /'studio\.preview_refresh'/,
  'el guest debe exponer refresh explícito del preview');
assert.match(studio, /refreshPreviews: refreshStudioPreviews/,
  'UI Studio debe poder re-publicar previews montados');
assert.match(live, /componentSourceRef\.current = \{ js: componentJs, css: componentCss \}/,
  'el replay de arranque debe leer la fuente actual y no un closure obsoleto');
assert.match(live, /startupReplayTimer = setTimeout[\s\S]{0,700}pushComponentPreview\(componentSourceRef\.current\)[\s\S]{0,180}reportComponentPreviewRect\(visible\)/,
  'al montar el controlador debe reenviar fuente y geometría después de arrancar el bridge');
assert.match(live, /clearTimeout\(startupReplayTimer\)/,
  'el replay de arranque debe cancelarse al desmontar la sesión');
assert.match(live, /reportPreview: \(\) => \{[\s\S]{0,800}if \(visible\) pushComponentPreview\(componentSourceRef\.current\)[\s\S]{0,120}reportComponentPreviewRect\(visible\)/,
  'al volver a UI Studio, preview_refresh debe reconstruir fuente y geometría del componente');
assert.match(live, /\}, \[kind, componentSlug, componentJs, componentCss, previewMode\]\);/,
  'cambiar de componente debe republicar la fuente aunque ambos componentes tengan código idéntico');
assert.match(live, /\}, \[kind, view, togglePane, viewport, previewMode, secondaryViewport, componentSlug\]\);/,
  'el observador de geometría no debe conservar el slug del componente anterior');
assert.match(live, /secondaryPreviewIdRef = useRef/,
  'cada vista dual debe tener identidad de renderer independiente');
assert.match(live, /title=\$\{kind === 'component' \? 'Comparar dos viewports'/,
  'el control dual debe vivir junto a los selectores del Preview');
assert.match(live, /previewMode: data\.previewMode === 'dual' \? 'dual' : 'single'/,
  'el modo dual debe normalizarse antes de restaurarlo desde la base de datos');
assert.match(live, /secondaryViewport: normalizeViewport\(data\.secondaryViewport, '1366px'\)/,
  'Laptop debe ser el viewport secundario predeterminado');
assert.match(live, /match\(\/\^\(\\d\+\)px\$\/\)/,
  'Responsive 100% no debe interpretarse como un viewport fijo de 100px');
assert.match(live, /Chrome lo suspende en[\s\S]{0,180}reportComponentPreviewRect\(true\)/,
  'cambiar viewport debe publicar geometría aunque la pestaña esté en segundo plano');
assert.match(live, /renderToken: target\.slot === 'primary'/,
  'sólo el Preview canónico debe competir por el ACK exacto de una tool');
assert.match(labs, /slot: data\.payload\?\.slot === 'secondary' \? 'secondary' : 'primary'/,
  'status debe distinguir las vistas primaria y secundaria');
assert.match(labs, /viewport: data\.payload\?\.viewport \|\| '100%'/,
  'status debe exponer el viewport de cada Preview');
assert.match(directHost, /const logicalWidth = Math\.max[\s\S]{0,800}frame\.style\.transform = scale < 1/,
  'la miniatura Laptop debe conservar su ancho lógico y escalarse sólo visualmente');
assert.match(vesperBridge, /const logicalWidth = Math\.max[\s\S]{0,800}iframe\.style\.transform = scale < 1/,
  'el renderer embebido también debe conservar el ancho lógico de Laptop');
assert.match(tool, /"preview_mode": "previewMode", "secondary_viewport": "secondaryViewport"/,
  'la tool debe controlar el modo dual y su segundo viewport');
assert.match(labs, /frame\?\.labId !== activeId[\s\S]{0,100}previewFramesRef\.current\.delete/,
  'al cambiar de Lab deben invalidarse geometrías antiguas');
assert.match(labs, /activeRef\.current = active/,
  'el bridge estable debe leer active desde ref y no desde un closure viejo');
assert.match(labs, /\}, \[app\.id\]\);/,
  'el bridge del Lab no debe reiniciarse sólo por cambiar active');
assert.match(labs, /queueMicrotask\(\(\) => \{[\s\S]{0,180}studio\.preview_refresh/,
  'la re-publicación debe ocurrir después de invalidar geometrías antiguas');

assert.match(tool, /"action": "sync_preview"[\s\S]{0,260}"mount": False/,
  'write/edit + preview deben sincronizar sin montar o navegar');
assert.match(live, /renderToken = `component:/,
  'cada refresh de componente debe tener token de render único');
assert.match(live, /waitForPagePreviewRender\(renderToken\)/,
  'la página visible debe esperar el load de su iframe srcdoc');
assert.match(app, /renderToken: source\.renderToken \|\| null/,
  'el renderer externo debe devolver el token exacto renderizado');
assert.match(directHost, /VESPER_LAB_PREVIEW_RENDERED/,
  'la pestaña Vesper directa debe devolver el ACK del renderer a Labs');
assert.match(directHost, /const pendingSources = new Map\(\)/,
  'el host debe conservar renders con ACK pendiente durante el montaje');
assert.match(directHost, /pendingSources\.get\(id\) \|\| sources\.get\(id\)/,
  'un render inicial sin token no debe desplazar al solicitado');
assert.match(directHost, /if \(clearedPending && sources\.get\(id\) !== pending\) deliver\(id\)/,
  'un ACK ordinario no debe crear un bucle de reenvíos');
assert.match(directHost, /cleanupTimers\.set\(id, setTimeout[\s\S]*frames\.delete\(id\)[\s\S]*pendingSources\.delete\(id\)/,
  'un Preview desmontado debe liberar iframe y cachés tras el debounce');
assert.match(vesperBridge, /relayRenderedLabPreview/,
  'la superficie embebida debe devolver el ACK del renderer a Vesper');
assert.match(labs, /sync_preview:\s*\{/,
  'Labs debe exponer sincronización explícita antes de captura');
assert.match(labs, /const rendered = await waitForPreviewRender\(renderToken\)/,
  'Labs debe esperar el ACK exacto del componente antes de capturar');
assert.match(labs, /rendered\.previewId && rendered\.previewId !== frame\.previewId/,
  'el ACK aceptado debe pertenecer al Preview visible exacto');
assert.match(live, /renderToken = `component:\$\{sessionId\}/,
  'control debe identificar el render exacto que solicitó');
assert.match(labs, /result\?\.live\?\.renderToken[\s\S]{0,260}waitForPreviewRender\(renderToken\)/,
  'control debe esperar el ACK del Preview antes de declarar éxito');
assert.match(labs, /if \(!rendered\?\.ok\) throw new Error/,
  'un error de sintaxis del componente debe propagarse a la tool');
assert.match(labs, /findVisiblePreview\(result\.live\.kind, result\.live\.slug, result\.live\.sessionId\)/,
  'dos paneles con el mismo slug deben validar el ACK contra la sesión solicitada');
assert.match(labs, /function cancelPreviewRenderWaiters[\s\S]{0,500}El usuario cambió la distribución/,
  'un cambio manual de layout debe cancelar la espera del render');
assert.match(labs, /studioUserLayoutRef[\s\S]*await bridge\.call\('studio\.control',[\s\S]*chosen\.split \? 'split' : 'single'/,
  'la última selección manual debe restaurarse si una orden en vuelo llega después');
assert.match(studio, /layout === 'single' && pane === 'right'/,
  'single + panel B debe rechazarse como una orden contradictoria');
assert.match(studio, /if \(pane === 'right'\) patch\.split = true/,
  'pedir panel B debe montar automáticamente la vista dividida');

console.log('VESPER_UI_STUDIO_LIVE_PREVIEW_OK');

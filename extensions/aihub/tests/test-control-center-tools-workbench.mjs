import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const api = fs.readFileSync('ui/modules/aurora/scripts/tools.js', 'utf8');

assert.match(view, /function ToolsView\(\{ tools, reload \}\)/);
assert.match(view, /Tool Workbench/, 'Tools expone un workbench operativo');
assert.match(view, /usePersistedState\('vesper_tool_presets', \[\]\)/, 'los presets viven en el estado durable de Vesper');
assert.match(view, /const presets = [\s\S]{0,360}\.slice\(0, 40\)/, 'la colección de presets queda acotada');
assert.match(view, /function savePreset\(\)/, 'el workbench puede guardar la ejecución actual');
assert.match(view, /JSON\.parse\(rawInput\)/, 'un preset no guarda JSON inválido');
assert.match(view, /toolName: tool\.name/, 'el preset conserva la tool seleccionada');
assert.match(view, /input: rawInput/, 'el preset conserva exactamente su JSON');
assert.match(view, /Guardar preset/, 'la UI expone guardado de presets');
assert.match(view, /function loadPreset\(preset\)/, 'los presets pueden cargarse al editor');
assert.match(view, /setSelected\(preset\.toolName\)/, 'cargar preset restaura la tool');
assert.match(view, /setInput\(String\(preset\.input \|\| '\{\}'\)\)/, 'cargar preset restaura el JSON');
assert.match(view, /async function runPreset\(preset\)/, 'un preset puede ejecutarse directamente');
assert.match(view, /ejecutarTool\(preset\.toolName, preset\.input \|\| '\{\}'\)/, 'ejecutar preset usa tool y argumentos guardados');
assert.match(view, /Ejecutar preset/, 'la UI expone re-ejecución directa');
assert.match(view, /Eliminar preset/, 'los presets se pueden eliminar');
assert.match(view, /const \[running, setRunning\] = useState\(false\)/, 'el workbench protege ejecuciones concurrentes desde la UI');
assert.match(api, /JSON\.parse\(input\)/, 'la API mantiene validación JSON antes del POST');
assert.match(api, /\/tools\/\$\{encodeURIComponent\(name\)\}\/run/, 'el workbench usa el endpoint real del Tool Registry');

console.log('CONTROL_CENTER_TOOLS_WORKBENCH_OK');

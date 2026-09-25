import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const api = fs.readFileSync('ui/modules/aurora/scripts/mcp.js', 'utf8');

assert.match(view, /MCP Request Workbench/, 'MCP expone una consola operativa con historial');
assert.match(view, /usePersistedState\('vesper_mcp_rpc_history', \[\]\)/, 'el historial RPC vive en Vesper DB');
assert.match(view, /\.slice\(0, 24\)/, 'el historial queda acotado');
assert.match(view, /function compactMcpHistoryValue\(value, maxChars = 12000\)/, 'respuestas enormes se compactan antes de persistir');
assert.match(view, /truncated: true, preview:/, 'la compactación conserva un preview explícito');
assert.match(view, /function recordRpcHistory\(methodName, paramsText, resultValue = null, errorText = ''\)/, 'cada ejecución produce una entrada estructurada');
assert.match(view, /method: String\(methodName/, 'el historial conserva method');
assert.match(view, /params: String\(paramsText \|\| '\{\}'\)\.slice\(0, 12000\)/, 'el historial conserva params con límite');
assert.match(view, /ts: Date\.now\(\)/, 'cada request conserva timestamp');
assert.match(view, /async function executeRpc\(methodName, paramsText\)/, 'la ejecución compartida sirve para requests nuevos y repetidos');
assert.match(view, /recordRpcHistory\(methodValue, paramsValue, response, ''\)/, 'éxitos guardan respuesta');
assert.match(view, /recordRpcHistory\(methodValue, paramsValue, null, message\)/, 'errores también quedan en historial');
assert.match(view, /function loadRpcHistory\(entry\)/, 'un request histórico puede cargarse al editor');
assert.match(view, /async function rerunRpcHistory\(entry\)/, 'un request histórico puede re-ejecutarse');
assert.match(view, /Re-ejecutar/, 'la UI expone re-ejecución directa');
assert.match(view, /Limpiar historial/, 'el historial puede limpiarse explícitamente');
assert.match(view, /const \[runningRpc, setRunningRpc\] = useState\(false\)/, 'la UI evita ejecuciones RPC concurrentes accidentales');
assert.match(api, /postJSON\('\/mcp\/rpc'/, 'el workbench usa el bridge MCP real');
assert.match(api, /jsonrpc: '2\.0'/, 'la llamada conserva JSON-RPC 2.0');

console.log('CONTROL_CENTER_MCP_WORKBENCH_OK');

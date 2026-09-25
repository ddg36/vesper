import assert from 'node:assert/strict';
import fs from 'node:fs';

const tool = fs.readFileSync('ui/components/ai-chat/PiToolExecution.js', 'utf8');
const runtime = fs.readFileSync('ui/components/ai-chat/PiRuntimeOverview.js', 'utf8');
const bridge = fs.readFileSync('src/pi/bridge.py', 'utf8');
const ws = fs.readFileSync('ui/components/shared/ai-chat-ws.js', 'utf8');
const chat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');
const css = fs.readFileSync('ui/components/ai-chat/ai-chat.tools.css', 'utf8');

assert.match(tool, /name === 'bash'.*\$ /s, 'bash debe conservar gramática tipo Pi');
for (const name of ['read','write','edit','grep','find','ls']) assert.ok(tool.includes(`name === '${name}'`), `falta resumen específico ${name}`);
assert.match(runtime, /info\?\.piRuntime/, 'runtime visual debe usar metadata del bridge');
assert.match(runtime, /changelog\.show/, 'frontend debe obedecer la decisión de changelog del runtime Pi');
assert.match(ws, /piRuntime:\s+msg\.pi_runtime/, 'WS debe transportar metadata Pi estructurada');
assert.match(ws, /const _sessionInfoCbs = new Set\(\)/, 'session info debe admitir múltiples consumidores');
assert.match(ws, /_emitSessionInfo\(_lastSessionInfo\)/, 'cada status debe difundirse a todos los consumidores');
assert.match(ws, /msg\.type === 'pi_runtime_update'/, 'WS debe fusionar actualizaciones de runtime Pi');
assert.match(runtime, /runtime\.forge_count/, 'Tool Forge debe preferir el conteo nativo de Pi');
assert.match(bridge, /tool_forge\.list_packages\(\)/, 'runtime Pi debe usar el catálogo autoritativo de Tool Forge');
assert.match(chat, /PiRuntimeOverview/, 'transcript local debe embeber runtime Pi aunque tenga mensajes');
assert.match(chat, /<\$\{PiToolExecution\}/, 'histórico/live deben usar el renderer compartido');
assert.doesNotMatch(chat, /class=\$\{'message tool-execution '/, 'el turno Pi vivo no debe conservar el renderer legacy');
assert.match(css, /\.pi-tool-line/, 'CSS del renderer debe vivir bajo ui\/components');
assert.doesNotMatch(tool, /rounded-xl|w-8 h-8|bg-black/, 'renderer Pi no debe volver a tarjeta genérica');
console.log('PI_RUNTIME_VISUALS_OK');

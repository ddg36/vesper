import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const cc = path.join(root, 'ui/modules/inicio/control-center');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'vesper-home-phase6-'));

const runtimeSource = await fs.readFile(path.join(cc, 'agent-runtime.js'), 'utf8');
const runtimePath = path.join(temp, 'agent-runtime.mjs');
await fs.writeFile(runtimePath, runtimeSource);
const runtime = await import(pathToFileURL(runtimePath).href + `?t=${Date.now()}`);

assert.deepEqual(runtime.AGENT_KINDS.map(item => item.id), ['code', 'web', 'research', 'files']);
assert.equal(runtime.normalizeAgentKind('unknown'), 'code');
assert.match(runtime.buildAgentSystemPrompt('web'), /confirmación humana/i);
assert.match(runtime.buildAgentSystemPrompt('code'), /read\/grep\/find\/bash\/edit\/write/);
assert.equal(runtime.agentPhaseForEvent({ type: 'tool_execution_start' }, 'planning'), 'execution');
assert.equal(runtime.agentPhaseForEvent({ type: 'message_end', message: {} }, 'execution'), 'verification');
assert.equal(runtime.agentPhaseForEvent({ type: 'agent_end', willRetry: false }, 'execution'), 'verification');
assert.equal(runtime.phaseIndex('verification'), 3);
assert.deepEqual(runtime.collectAgentArtifacts({ blocks: [
  { tipo: 'tool', status: 'success', name: 'write', arguments: { path: 'src/a.js' } },
  { tipo: 'tool', status: 'success', name: 'read', arguments: { path: 'src/b.js' } },
  { tipo: 'tool', status: 'success', name: 'edit', arguments: { path: 'src/a.js' } },
] }), [{ path: 'src/a.js', tool: 'write' }]);

const [core, module, host, reducer, css, phaseDoc] = await Promise.all([
  fs.readFile(path.join(cc, 'core-modules.js'), 'utf8'),
  fs.readFile(path.join(cc, 'modules/agent-module.js'), 'utf8'),
  fs.readFile(path.join(cc, 'module-host.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/ai-chat/scripts/chat/pi-turn-reducer.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/inicio.css'), 'utf8'),
  fs.readFile(path.join(cc, 'PHASE-6-AGENT-CANVAS.md'), 'utf8'),
]);

assert.match(core, /id: 'agent'[\s\S]*keepAliveWhen: instance => instance\?\.state\?\.runtimeActive === true/);
assert.match(core, /modules\/agent-module\.js/);
assert.doesNotMatch(core, /id: 'agent'[\s\S]{0,700}modules\/external-module\.js/);
assert.match(module, /sendToAIChat/);
assert.match(module, /createPiTurnState/);
assert.match(module, /reducePiTurn/);
assert.match(module, /onConfirmRequest/);
assert.match(module, /Permitir una vez/);
assert.match(module, /runtimeActive: true/);
assert.match(module, /Ya hay otra instancia de Agent ejecutándose/);
assert.match(module, /chatActualId\.value = previousChat/);
assert.match(runtimeSource, /Objective/);
assert.match(runtimeSource, /Planning/);
assert.match(runtimeSource, /Execution/);
assert.match(runtimeSource, /Verification/);
assert.match(runtimeSource, /Result/);
assert.match(host, /keepAliveFor/);
assert.match(reducer, /nextAssistantAfterTool/);
assert.match(phaseDoc, /no hay auto-aprobación/i);

const agentCss = css.slice(css.indexOf('Agent hosted by Home'));
assert.match(agentCss, /\.home-agent-module/);
assert.doesNotMatch(agentCss, /backdrop-filter\s*:/);
assert.doesNotMatch(agentCss, /animation\s*:[^;]*infinite/i);

console.log('HOME_CONTROL_CENTER_PHASE6_OK');

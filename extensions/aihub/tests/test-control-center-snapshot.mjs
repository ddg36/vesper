import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const start = source.indexOf('const _vigiliaRecentHistory');
const end = source.indexOf('async function _vigiliaCancelBackend', start);
assert.ok(start >= 0 && end > start, 'Control Center snapshot helpers must exist');

let endpoints = [];
const ctx = vm.createContext({
  globalThis: null,
  console,
  Date,
  Map,
  Set,
  String,
  Number,
  Boolean,
  Object,
  Array,
  Math,
  async getBrowserInstanceId() { return 'browser-a'; },
  VesperEndpointRegistry: {
    async list() { return endpoints.map(endpoint => ({ ...endpoint })); },
  },
  VesperControlIdentities: {
    async load() { return {}; },
    resolve(endpoint) {
      return {
        key: `${endpoint.providerId}::${endpoint.conversationKey || endpoint.endpointId}`,
        label: endpoint.pageTitle || endpoint.providerId || endpoint.endpointId,
        role: null,
        automaticLabel: endpoint.pageTitle || endpoint.providerId || endpoint.endpointId,
        customLabel: false,
        customRole: false,
      };
    },
  },
});
ctx.globalThis = ctx;
vm.runInContext(`
  const _vigiliaProgressRuns = new Map();
  const _vigiliaExecutions = new Map();
  ${source.slice(start, end)}
  globalThis.__controlTest = {
    createBatch: _vigiliaCreateBatchTelemetry,
    updateChild: _vigiliaUpdateBatchChild,
    snapshot: _vesperControlSnapshot,
    authorizeCancel: _vigiliaControlCancelAuthorization,
    authorizeWrite: _vesperControlWriteAuthorization,
    recordHistory: _vigiliaRecordRecentHistory,
    history: _vigiliaRecentHistory,
    progress: _vigiliaProgressRuns,
    executions: _vigiliaExecutions,
  };
`, ctx, { filename: 'control-center-snapshot-helpers.js' });

const api = ctx.__controlTest;
const now = Date.now();

assert.deepEqual(JSON.parse(JSON.stringify(api.authorizeCancel(
  { owner: { browserInstanceId: 'browser-a' } },
  { surface: 'sidepanel', surfaceInstanceId: 'surface-1', browserInstanceId: 'browser-a' },
))), { ok: true });
assert.equal(api.authorizeCancel(
  { owner: { browserInstanceId: 'browser-a' } },
  { surface: 'sidepanel', surfaceInstanceId: 'surface-1', browserInstanceId: 'browser-b' },
).error, 'execution belongs to another browser instance');
assert.equal(api.authorizeCancel(
  { owner: { browserInstanceId: 'browser-a' } },
  { surface: 'unknown', surfaceInstanceId: 'surface-1', browserInstanceId: 'browser-a' },
).error, 'invalid_control_center_context');
assert.deepEqual(JSON.parse(JSON.stringify(await api.authorizeWrite(
  { surface: 'newtab', surfaceInstanceId: 'surface-1', browserInstanceId: 'browser-a' },
))), { ok: true });
assert.equal((await api.authorizeWrite(
  { surface: 'newtab', surfaceInstanceId: 'surface-1', browserInstanceId: 'browser-b' },
)).error, 'control center belongs to another browser instance');
assert.equal((await api.authorizeWrite(
  { surface: 'unknown', surfaceInstanceId: 'surface-1', browserInstanceId: 'browser-a' },
)).error, 'invalid_control_center_context');
const run = {
  owner: { tabId: 11, frameId: 0, windowId: 7, provider: 'chatgpt' },
  tabId: 11,
  requestId: 'run-1',
  tool: 'multi_tool',
  requestIds: ['run-1:a', 'run-1:b'],
  startedAt: now - 1000,
  batch: api.createBatch({
    mode: 'parallel',
    tools: [
      { id: 'a', tool: 'read', args: {} },
      { id: 'b', tool: 'bash', args: {} },
    ],
  }),
};
api.updateChild(run, { id: 'a' }, 'executing');
api.updateChild(run, { id: 'a' }, 'completed', { ok: true, kind: 'tool_result' });
api.updateChild(run, { id: 'b' }, 'executing');
api.executions.set('11:0:document', run);
api.progress.set('run-1', {
  startedAt: run.startedAt,
  phase: 'executing',
  updatedAt: now,
  toolName: 'multi_tool',
  args: {},
  detail: {},
});

endpoints = [
  {
    endpointId: 'chatgpt-main', tabId: 11, frameId: 0,
    providerId: 'chatgpt', conversationKey: '/c/test', pageTitle: 'Vesper Control Center — ChatGPT',
    state: 'idle', composerReady: true, lastHeartbeat: now,
  },
  {
    endpointId: 'gemini-old', tabId: 22, frameId: 0,
    providerId: 'gemini', conversationKey: '/app/test',
    state: 'offline', composerReady: false, lastHeartbeat: now - 30000,
  },
];

const first = await api.snapshot();
assert.equal(first.version, 1);
assert.deepEqual(JSON.parse(JSON.stringify(first.summary)), {
  endpoints: 2,
  online: 1,
  working: 1,
  problems: 1,
});
const chatgpt = first.nodes.find(node => node.endpoint.endpointId === 'chatgpt-main');
assert.equal(chatgpt.identity.label, 'Vesper Control Center — ChatGPT');
assert.equal(chatgpt.identity.role, null);
assert.equal(chatgpt.execution.requestId, 'run-1');
assert.equal(chatgpt.execution.tool, 'multi_tool');
assert.equal(chatgpt.execution.batch.mode, 'parallel');
assert.equal(chatgpt.execution.batch.children[0].state, 'completed');
assert.equal(chatgpt.execution.batch.children[1].state, 'executing');
const offline = first.nodes.find(node => node.endpoint.endpointId === 'gemini-old');
assert.equal(offline.execution, null, 'offline endpoints must not expose an attached active execution');
assert.equal(first.orphanExecutions.length, 0);
assert.equal(first.recentHistory.length, 0);

api.recordHistory(run, 'completed', { update: '' }, now + 1000);
assert.equal(api.history.length, 1);
assert.equal(api.history[0].requestId, 'run-1');
assert.equal(api.history[0].phase, 'completed');
assert.equal(api.history[0].durationMs, 2000);
assert.equal(api.history[0].batch.children[0].state, 'completed');
api.recordHistory(run, 'cancelled', { update: 'late replacement' }, now + 1200);
assert.equal(api.history.length, 1, 'history must deduplicate by requestId');
assert.equal(api.history[0].phase, 'cancelled');
assert.equal(api.history[0].update, 'late replacement');
for (let i = 2; i <= 7; i++) {
  api.recordHistory({
    owner: { tabId: i, frameId: 0, windowId: 7 },
    requestId: `run-${i}`, tool: 'read', requestIds: [`run-${i}`],
    startedAt: now - i * 10, batch: null,
  }, 'completed', {}, now + i);
}
assert.equal(api.history.length, 5, 'history must stay bounded to five entries');
assert.equal(api.history[0].requestId, 'run-7');
assert.equal(api.history.at(-1).requestId, 'run-3');

api.executions.set('99:0:document', {
  owner: { tabId: 99, frameId: 0, windowId: 7 },
  tabId: 99,
  requestId: 'orphan-1',
  tool: 'read',
  requestIds: ['orphan-1'],
  startedAt: now - 100,
  batch: null,
});
const second = await api.snapshot();
assert.equal(second.summary.working, 2);
assert.equal(second.orphanExecutions.length, 1);
assert.equal(second.orphanExecutions[0].requestId, 'orphan-1');
assert.equal(second.recentHistory.length, 5);
assert.equal(second.recentHistory[0].requestId, 'run-7');

console.log('VESPER_CONTROL_SNAPSHOT_OK');

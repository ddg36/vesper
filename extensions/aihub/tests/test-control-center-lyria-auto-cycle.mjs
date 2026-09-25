import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const storage = new Map();
// Backend simulado para control-identities.js (ya no usa chrome.storage.local).
const identitiesBackend = new Map(); // clave -> {label, role, actualizado}
let uuid = 0;
let sentDelivery = null;
let deliveryCount = 0;
let executionTarget = null;
let snapshots = [];

const ctx = vm.createContext({
  globalThis: null,
  console,
  Date,
  String,
  Number,
  Object,
  Array,
  Set,
  Map,
  Math,
  Promise,
  JSON,
  RegExp,
  Error,
  setTimeout,
  clearTimeout,
  crypto: { randomUUID: () => `uuid-${++uuid}` },
  VESPER: 'http://fake-vesper',
  _hdrs: () => ({ 'Content-Type': 'application/json' }),
  async fetch(url, opts = {}) {
    if (opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      const label = String(body.label || '').trim();
      const role = String(body.role || '').trim();
      if (!label && !role) identitiesBackend.delete(body.clave);
      else identitiesBackend.set(body.clave, { label, role, actualizado: Math.floor(Date.now() / 1000) });
      return { ok: true, json: async () => ({ ok: true }) };
    }
    const out = {};
    for (const [clave, v] of identitiesBackend) out[clave] = v;
    return { ok: true, json: async () => out };
  },
  chrome: {
    storage: {
      local: {
        async get(keys) {
          const result = {};
          for (const key of keys || []) if (storage.has(key)) result[key] = storage.get(key);
          return result;
        },
        async set(values) {
          for (const [key, value] of Object.entries(values || {})) storage.set(key, value);
        },
      },
    },
  },
});
ctx.globalThis = ctx;

for (const file of [
  'extensions/aihub/background/control-identities.js',
  'extensions/aihub/background/control-missions.js',
  'extensions/aihub/background/control-orchestrator.js',
]) {
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
}

const identities = ctx.VesperControlIdentities;
const missions = ctx.VesperControlMissions;
const orchestrator = ctx.VesperLyriaOrchestrator;
const driverTarget = { providerId: 'chatgpt', conversationKey: '/c/driver', pageTitle: 'Driver chat' };
const reviewerTarget = { providerId: 'gemini', conversationKey: '/app/reviewer', pageTitle: 'Reviewer chat' };
await identities.set(driverTarget, { label: 'Driver Alpha', role: 'DRIVER' });
await identities.set(reviewerTarget, { label: 'Reviewer Beta', role: 'REVIEWER' });
const driverKey = identities.keyFor(driverTarget);
const reviewerKey = identities.keyFor(reviewerTarget);

ctx.VesperCdpDeliver = {
  async deliver(spec) {
    executionTarget = { tabId: spec.tabId ?? null, paneId: spec.paneId || '', targetUrl: spec.targetUrl || '' };
    if (spec.op === 'tool_snapshot') {
      const current = snapshots[Math.max(0, Math.min(snapshotIndex - 1, snapshots.length - 1))] || {};
      const text = String(current.text || current.raw || '').trim();
      let hallazgo = { ok: false, error: null };
      try {
        const parsed = JSON.parse(text);
        if (parsed?.tool) hallazgo = { ok: true, tool: parsed.tool, args: parsed.args || {}, bruto: text };
      } catch (_) {}
      return { ok: true, hallazgo, turnId: current.turnId || '' };
    }
    if (spec.op !== 'read') return { ok: false, error: `unexpected_op:${spec.op}` };
    const current = snapshots[Math.min(snapshotIndex++, snapshots.length - 1)] || {};
    const text = String(current.text || current.raw || '').trim();
    return {
      ok: true,
      generando: !!current.generating,
      turnos: Number(current.turnCount || (current.turnId ? 1 : 0)),
      firmas: [text ? `${text.length}:${text}` : ''],
      texto: text,
    };
  },
  async deliverFeedback(spec) {
    sentDelivery = { requestId: spec.requestId, text: spec.text };
    deliveryCount++;
    return { ok: true, via: 'cdp_test' };
  },
};
let snapshotIndex = 0;

ctx.VesperEndpointRegistry = {
  async list() {
    const now = Date.now();
    return [
      { endpointId: 'ep-driver', tabId: 11, frameId: 0, providerId: 'chatgpt', conversationKey: '/c/driver', pageTitle: 'Driver chat', state: 'idle', composerReady: true, lastHeartbeat: now },
      { endpointId: 'ep-reviewer', tabId: 22, frameId: 0, providerId: 'gemini', conversationKey: '/app/reviewer', pageTitle: 'Reviewer chat', state: 'idle', composerReady: true, lastHeartbeat: now },
    ];
  },
};

vm.runInContext(fs.readFileSync('extensions/aihub/background/control-auto-cycle.js', 'utf8'), ctx, {
  filename: 'extensions/aihub/background/control-auto-cycle.js',
});
const auto = ctx.VesperLyriaAutoCycle;
assert.ok(auto, 'VesperLyriaAutoCycle must be exported');
assert.equal(typeof auto.runNext, 'function');

const mission = await missions.create({
  name: 'Auto cycle E2E',
  objective: 'Produce a checked implementation.',
  participants: [driverKey, reviewerKey],
});
const step = await missions.addStep(mission.id, { instruction: 'Inspect the implementation and report the result.' });
const reviewerLease = await orchestrator.acquire(mission.id, reviewerKey, { ttlMs: 120000 });
assert.equal(reviewerLease.writerKey, reviewerKey);

snapshotIndex = 0;
snapshots = [
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 'a1', text: 'old answer', raw: 'old answer' },
  { adapter: 'chatgpt', composerReady: true, generating: true, state: 'generating', turnId: 'a2', text: '{"tool":"bash","args":{"command":"echo hi"}}', raw: '{"tool":"bash","args":{"command":"echo hi"}}' },
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 'a2', text: '{"tool":"bash","args":{"command":"echo hi"}}', raw: '{"tool":"bash","args":{"command":"echo hi"}}' },
  { adapter: 'chatgpt', composerReady: true, generating: true, state: 'generating', turnId: 'a3', text: 'Final checked result', raw: 'Final checked result' },
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 'a3', text: 'Final checked result', raw: 'Final checked result' },
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 'a3', text: 'Final checked result', raw: 'Final checked result' },
];

const result = await auto.runNext(mission.id, { timeoutMs: 500, pollMs: 1, settleMs: 2 });
assert.equal(result.ok, true);
assert.equal(result.stepId, step.id);
assert.equal(result.writerKey, driverKey);
assert.equal(result.reviewerKey, reviewerKey);
assert.equal(result.result, 'Final checked result');
assert.equal(executionTarget.tabId, 11);
assert.equal(executionTarget.paneId, '');
assert.equal(sentDelivery.requestId.startsWith(`lyria-${mission.id}-${step.id}-`), true);
assert.match(sentDelivery.text, /Auto cycle E2E/);
assert.match(sentDelivery.text, /Produce a checked implementation/);
assert.match(sentDelivery.text, /Inspect the implementation and report the result/);

const loaded = (await missions.load()).find(item => item.id === mission.id);
const completed = loaded.steps.find(item => item.id === step.id);
assert.equal(completed.status, 'done');
assert.equal(completed.assigneeKey, driverKey);
assert.equal(completed.result, 'Final checked result');
const finalLease = await orchestrator.status(mission.id);
assert.equal(finalLease.active, true);
assert.equal(finalLease.writerKey, reviewerKey);
assert.equal(finalLease.generation, 3, 'reviewer -> driver -> reviewer must fence each handoff');

await assert.rejects(
  () => auto.runNext(mission.id, { timeoutMs: 50, pollMs: 1, settleMs: 2 }),
  /mission_step_not_available/,
);

const specificMission = await missions.create({
  name: 'Specific step auto cycle',
  objective: 'Run a selected pending step without consuming earlier work.',
  participants: [driverKey, reviewerKey],
});
const specificFirst = await missions.addStep(specificMission.id, { instruction: 'Keep this Step pending.' });
const specificSecond = await missions.addStep(specificMission.id, { instruction: 'Execute this Step directly.' });
await orchestrator.acquire(specificMission.id, reviewerKey, { ttlMs: 120000 });
snapshotIndex = 0;
snapshots = [
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 's1', text: 'old', raw: 'old' },
  { adapter: 'chatgpt', composerReady: true, generating: true, state: 'generating', turnId: 's2', text: 'Specific final', raw: 'Specific final' },
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 's2', text: 'Specific final', raw: 'Specific final' },
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 's2', text: 'Specific final', raw: 'Specific final' },
];
const specificResult = await auto.runNext(specificMission.id, { stepId: specificSecond.id, timeoutMs: 500, pollMs: 1, settleMs: 2 });
assert.equal(specificResult.stepId, specificSecond.id);
const specificLoaded = (await missions.load()).find(item => item.id === specificMission.id);
assert.equal(specificLoaded.steps.find(item => item.id === specificFirst.id).status, 'todo', 'Step anterior queda pendiente');
assert.equal(specificLoaded.steps.find(item => item.id === specificSecond.id).status, 'done', 'Step solicitado termina');
assert.equal(specificLoaded.steps.find(item => item.id === specificSecond.id).result, 'Specific final');

const concurrentMission = await missions.create({
  name: 'Concurrent auto cycle',
  objective: 'Only one automatic runner may claim a step.',
  participants: [driverKey, reviewerKey],
});
await missions.addStep(concurrentMission.id, { instruction: 'Run exactly once.' });
await orchestrator.acquire(concurrentMission.id, reviewerKey, { ttlMs: 120000 });
snapshotIndex = 0;
snapshots = [
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 'b1', text: 'old', raw: 'old' },
  { adapter: 'chatgpt', composerReady: true, generating: true, state: 'generating', turnId: 'b2', text: 'Concurrent final', raw: 'Concurrent final' },
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 'b2', text: 'Concurrent final', raw: 'Concurrent final' },
  { adapter: 'chatgpt', composerReady: true, generating: false, state: 'idle', turnId: 'b2', text: 'Concurrent final', raw: 'Concurrent final' },
];
const deliveriesBeforeConcurrent = deliveryCount;
const concurrentRuns = await Promise.allSettled([
  auto.runNext(concurrentMission.id, { timeoutMs: 500, pollMs: 1, settleMs: 2 }),
  auto.runNext(concurrentMission.id, { timeoutMs: 500, pollMs: 1, settleMs: 2 }),
]);
assert.equal(concurrentRuns.filter(item => item.status === 'fulfilled').length, 1, 'only one concurrent runner may execute the step');
assert.equal(concurrentRuns.filter(item => item.status === 'rejected').length, 1, 'the queued duplicate must observe no remaining step');
assert.match(String(concurrentRuns.find(item => item.status === 'rejected')?.reason?.message || ''), /mission_step_not_available/);
assert.equal(deliveryCount - deliveriesBeforeConcurrent, 1, 'concurrent duplicate must not submit to the provider');

console.log('CONTROL_CENTER_LYRIA_AUTO_CYCLE_OK');

import assert from 'node:assert/strict';
import { createModuleRegistry } from '../../../ui/modules/inicio/control-center/module-registry.js';
import { createActivityRegistry } from '../../../ui/modules/inicio/control-center/activity-registry.js';
import { createResumeRegistry } from '../../../ui/modules/inicio/control-center/resume-registry.js';

const listeners = new Set();
const records = [
  { id: 'agent:a', moduleId: 'agent', updatedAt: 20, lastFocusedAt: 25, state: { objective: 'Repair Home', runtimeActive: true } },
  { id: 'chat:a', moduleId: 'chat', updatedAt: 10, lastFocusedAt: 30, state: { chatId: 7, chatTitle: 'Architecture' } },
];
const instanceManager = {
  list: () => records.map(item => structuredClone(item)),
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
const stateStore = { subscribe: () => () => {} };

const registry = createModuleRegistry([
  {
    id: 'agent', title: 'Agent', icon: 'brain', load: async () => ({}),
    activity: ({ instances }) => instances.filter(x => x.moduleId === 'agent' && x.state.runtimeActive).map(x => ({ instanceId: x.id, title: x.state.objective, tone: 'working', priority: 10, updatedAt: x.updatedAt })),
    resume: ({ instances }) => instances.filter(x => x.moduleId === 'agent').map(x => ({ instanceId: x.id, title: x.state.objective, updatedAt: x.lastFocusedAt })),
  },
  {
    id: 'chat', title: 'Chat', icon: 'bot', load: async () => ({}),
    resume: ({ instances }) => instances.filter(x => x.moduleId === 'chat').map(x => ({ instanceId: x.id, title: x.state.chatTitle, updatedAt: x.lastFocusedAt })),
  },
]);

const activities = createActivityRegistry({ registry, instanceManager, stateStore });
const resumes = createResumeRegistry({ registry, instanceManager, stateStore });

assert.deepEqual(activities.list().map(x => [x.moduleId, x.instanceId, x.title, x.tone]), [
  ['agent', 'agent:a', 'Repair Home', 'working'],
]);
assert.deepEqual(resumes.list().map(x => [x.moduleId, x.instanceId, x.title]), [
  ['chat', 'chat:a', 'Architecture'],
  ['agent', 'agent:a', 'Repair Home'],
]);
assert.equal(resumes.list({ excludeInstanceId: 'chat:a' })[0].instanceId, 'agent:a');

let emitted = 0;
const off = activities.subscribe(() => emitted++);
activities.setContext({ personal: { launchers: [] } });
assert.equal(emitted, 1);
off();

activities.destroy();
resumes.destroy();
console.log('HOME_CONTINUITY_REGISTRIES_OK');

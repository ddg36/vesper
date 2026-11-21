import assert from 'node:assert/strict';
import { createHomeSurfaceCoordinator } from '../../../ui/modules/inicio/control-center/surface-coordinator.js';

class FakeTarget {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, fn) { const set = this.listeners.get(type) || new Set(); set.add(fn); this.listeners.set(type, set); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  emit(type) { for (const fn of this.listeners.get(type) || []) fn({ type }); }
}
class FakeDoc extends FakeTarget { constructor() { super(); this.visibilityState = 'visible'; } }

const channels = new Set();
function channelFactory() {
  const channel = {
    onmessage: null,
    postMessage(data) { for (const peer of channels) if (peer !== channel) peer.onmessage?.({ data }); },
    close() { channels.delete(channel); },
  };
  channels.add(channel);
  return channel;
}

const records = new Map([['agent:1', { id: 'agent:1', moduleId: 'agent', status: 'suspended' }]]);
const manager = {
  get(id) { const r = records.get(id); return r ? { ...r } : null; },
  focus(id) { records.get(id).status = 'ready'; return manager.get(id); },
  background(id) { records.get(id).status = 'background'; return manager.get(id); },
  suspend(id) { records.get(id).status = 'suspended'; return manager.get(id); },
};

const w1 = new FakeTarget(), d1 = new FakeDoc();
const w2 = new FakeTarget(), d2 = new FakeDoc();
const a = createHomeSurfaceCoordinator({ instanceManager: manager, channelFactory, windowRef: w1, documentRef: d1, surfaceId: 'surface:a' });
const b = createHomeSurfaceCoordinator({ instanceManager: manager, channelFactory, windowRef: w2, documentRef: d2, surfaceId: 'surface:b' });

a.mount({ id: 'agent:1', moduleId: 'agent' });
assert.equal(records.get('agent:1').status, 'ready');

d1.visibilityState = 'hidden';
d1.emit('visibilitychange');
assert.equal(records.get('agent:1').status, 'background');

b.mount({ id: 'agent:1', moduleId: 'agent' });
assert.equal(records.get('agent:1').status, 'ready', 'a visible surface keeps the instance ready');

b.dispose();
assert.equal(records.get('agent:1').status, 'background', 'hidden remaining surface keeps instance background');

a.dispose();
assert.equal(records.get('agent:1').status, 'suspended', 'last surface closing suspends the instance');

console.log('HOME_SURFACE_COORDINATOR_RUNTIME_OK');

import assert from 'node:assert/strict';
import { frameTask } from './frameTask.ts';

const originalRequest = globalThis.requestAnimationFrame;
const originalCancel = globalThis.cancelAnimationFrame;
const callbacks = new Map<number, FrameRequestCallback>();
let nextId = 0;
globalThis.requestAnimationFrame = callback => { const id = nextId++; callbacks.set(id, callback); return id; };
globalThis.cancelAnimationFrame = id => { callbacks.delete(id); };
const paint = () => {
  const current = [...callbacks.values()];
  callbacks.clear();
  current.forEach(callback => callback(0));
};
try {
  let calls = 0;
  const task = frameTask(() => calls++);
  for (let i = 0; i < 1000; i++) task.schedule();
  assert.equal(callbacks.size, 1, 'a burst must schedule only one frame, including frame id zero');
  paint();
  assert.equal(calls, 1);
  assert.equal(callbacks.size, 0, 'idle work must not schedule a perpetual frame loop');
  task.schedule();
  task.flush();
  task.flush();
  paint();
  assert.equal(calls, 2, 'pointer release flushes once without a later duplicate');
  task.schedule();
  task.cancel();
  task.flush();
  paint();
  assert.equal(calls, 2, 'unmount cancels pending work without executing it');
  task.schedule();
  paint();
  assert.equal(calls, 3, 'cancellation must not prevent a later gesture');
  let repeats = 0;
  const reentrant = frameTask(() => { if (++repeats === 1) reentrant.schedule(); });
  reentrant.schedule();
  paint();
  assert.equal(repeats, 1);
  paint();
  assert.equal(repeats, 2, 'notifications produced during a callback belong to the next frame');
  console.log('frameTask ok');
} finally {
  globalThis.requestAnimationFrame = originalRequest;
  globalThis.cancelAnimationFrame = originalCancel;
}

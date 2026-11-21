import assert from 'node:assert/strict';
import { QueuedAttachments } from './queuedAttachments.ts';

const store = new QueuedAttachments<string>();
store.observe({ steering: [], followUp: [] });
store.remember('steering', 'igual', ['imagen-1']);
store.remember('steering', 'igual', ['imagen-2']);
store.remember('followUp', 'igual', ['otra-imagen']);
store.remember('steering', 'sin imagen', []);
let queue = { steering: ['igual', 'igual', 'sin imagen'], followUp: ['igual'] };
store.observe(queue);
const taken = store.take(queue);
assert.deepEqual(taken.images.steering, [['imagen-1'], ['imagen-2'], []]);
assert.deepEqual(taken.images.followUp, [['otra-imagen']]);

// Cancel the second duplicate: the first must retain its own image.
taken.steering.splice(1, 1);
taken.images.steering.splice(1, 1);
assert.deepEqual(taken.steering, ['igual', 'sin imagen']);
assert.deepEqual(taken.images.steering, [['imagen-1'], []]);

// Pi consumed the first item but left an otherwise identical text in queue.
store.remember('steering', 'igual', ['primera']);
store.remember('steering', 'igual', ['segunda']);
store.observe({ steering: ['igual', 'igual'], followUp: [] });
store.observe({ steering: ['igual'], followUp: [] });
assert.deepEqual(store.take({ steering: ['igual'], followUp: [] }).images.steering, [['segunda']]);

// An unsuccessful enqueue must not leave an orphaned image in the next one.
const failed = store.remember('followUp', 'mismo', ['rechazada']);
store.forget('followUp', failed);
store.remember('followUp', 'mismo', ['correcta']);
assert.deepEqual(store.take({ steering: [], followUp: ['mismo'] }).images.followUp, [['correcta']]);
// Pi may send queue_update([]) before clear_queue's response.
store.remember('steering', 'último', ['imagen-guardada']);
store.observe({ steering: ['último'], followUp: [] });
store.pause();
store.observe({ steering: [], followUp: [] });
assert.deepEqual(store.take({ steering: ['último'], followUp: [] }).images.steering, [['imagen-guardada']]);
console.log('queue attachment regression tests ok');

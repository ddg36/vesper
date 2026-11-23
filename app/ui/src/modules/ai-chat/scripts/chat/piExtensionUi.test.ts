import assert from 'node:assert/strict';
import { applyPiExtensionUi as send, emptyPiExtensionUi, piWidgetsAt, publicPiStatuses } from './piExtensionUi.ts';

const ev = (method: string, details: Record<string, unknown> = {}) =>
  ({ type: 'extension_ui_request', method, ...details });
let ui = emptyPiExtensionUi();
ui = send(ui, ev('setStatus', { statusKey: 'speed', statusText: '128 tok/s' }));
ui = send(ui, ev('setStatus', { statusKey: 'vesper-auth-secret', statusText: 'true' }));
assert.deepEqual(publicPiStatuses(ui.statuses), [['speed', '128 tok/s']]);
assert.equal(send(ui, ev('setStatus', { statusKey: 'speed', statusText: '128 tok/s' })), ui,
  'identical plugin heartbeat must not rerender a 114K chat');
ui = send(ui, ev('setWidget', { widgetKey: 'measure', widgetLines: ['Prefill: 114K', 'Output: 128 t/s'], widgetPlacement: 'belowEditor' }));
assert.equal(send(ui, ev('setWidget', { widgetKey: 'measure', widgetLines: ['Prefill: 114K', 'Output: 128 t/s'], widgetPlacement: 'belowEditor' })), ui,
  'identical widget must not rerender');
assert.deepEqual(piWidgetsAt(ui.widgets, 'belowEditor')[0][1].lines, ['Prefill: 114K', 'Output: 128 t/s']);
ui = send(ui, ev('setTitle', { title: 'Pi 128 tok/s' }));
assert.equal(ui.title, 'Pi 128 tok/s');
ui = send(ui, ev('notify', { id: 'n1', message: 'Extension active', notifyType: 'info' }));
ui = send(ui, ev('notify', { id: 'n1', message: 'Extension active', notifyType: 'info' }));
assert.equal(ui.notices.length, 1, 'dedupe notification by Pi event id');
ui = send(ui, ev('setStatus', { statusKey: 'speed' }));
ui = send(ui, ev('setWidget', { widgetKey: 'measure' }));
assert.deepEqual(publicPiStatuses(ui.statuses), []);
assert.deepEqual(ui.widgets, {});
assert.equal(send(ui, { type: 'agent_end' }), ui, 'normal turn does not erase persistent plugin UI');
ui = send(ui, { type: 'vesper_process_exit' });
assert.deepEqual(ui, emptyPiExtensionUi(), 'Pi exit clears stale plugin UI');
console.log('Pi RPC extension UI: ok');

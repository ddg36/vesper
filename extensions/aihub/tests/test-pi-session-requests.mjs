import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const moduleURL = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const store = moduleURL('export const vesperOnline = {value:false};');
const source = (await fs.readFile(new URL('../../../ui/components/shared/ai-chat-ws.js', import.meta.url), 'utf8'))
  .replace("'../../store.js'", JSON.stringify(store));
globalThis.location = { protocol: 'http:', hostname: 'localhost' };
globalThis.localStorage = { getItem: () => '' };
class Socket extends EventTarget {
  static OPEN = 1;
  static CONNECTING = 0;
  readyState = 0;
  sent = [];
  constructor() {
    super();
    Socket.current = this;
    queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); });
  }
  send(value) { this.sent.push(JSON.parse(value)); }
  receive(value) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) })); }
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
}
globalThis.WebSocket = Socket;
const api = await import(moduleURL(source));
await api.connectAIChat();
const ws = Socket.current;
const tick = () => new Promise(resolve => setImmediate(resolve));

// Pi emits done before the UI has linked and hydrated the chosen session.
// The caller must remain busy until that asynchronous operation completes.
let release, resolved = false;
const binding = new Promise(resolve => { release = resolve; });
const turn = api.sendToAIChat({ message: '/fork entry', chat_id: 1,
  onCommandResult: () => binding }).then(() => { resolved = true; });
await tick();
ws.receive({ type: 'command_result', command: 'fork', data: { sessionPath: '/fork.jsonl' } });
ws.receive({ type: 'done' });
await tick();
assert.equal(resolved, false);
release();
await turn;

// Two concurrent history requests may arrive in reverse order.
const a = api.fetchPiHistory(1), b = api.fetchPiHistory(2);
await tick();
const requests = ws.sent.filter(message => message.type === 'session_history');
ws.receive({ type: 'session_history', id: requests[1].id, ok: true, sessionId: 'second' });
ws.receive({ type: 'session_history', id: requests[0].id, ok: true, sessionId: 'first' });
assert.equal((await a).sessionId, 'first');
assert.equal((await b).sessionId, 'second');

const failed = api.linkSession(3, '/missing.jsonl');
await tick();
ws.receive({ type: 'session_linked', id: ws.sent.at(-1).id, ok: false, error: 'Missing session' });
await assert.rejects(failed, /Missing session/);

// Queued messages require a correlated native acknowledgement.
const queued = api.enviarSteer('later', 2, [], 'follow_up');
await tick();
assert.equal(ws.sent.at(-1).operation, 'follow_up');
assert.equal(ws.sent.at(-1).chat_id, 2);
ws.receive({ type: 'queue_result', id: ws.sent.at(-1).id, ok: false, error: 'Queue rejected' });
await assert.rejects(queued, /Queue rejected/);
const cleared = api.clearPiQueue(2);
await tick();
assert.equal(ws.sent.at(-1).operation, 'clear_queue');
ws.receive({ type: 'queue_result', id: ws.sent.at(-1).id, ok: true, data: { steering: ['draft'], followUp: [] } });
assert.deepEqual((await cleared).data.steering, ['draft']);

// Extension widgets and editor/title changes cannot leak between chats.
let widgets;
const uiEvents = [];
api.onWidgetUpdate(value => { widgets = value; });
const unsubscribe = api.onExtensionUI(value => uiEvents.push(value));
api.selectPiWidgetChat(1);
ws.receive({ type: 'widget', chat_id: 2, key: 'status', lines: ['second'], placement: 'belowEditor' });
assert.deepEqual(widgets, {});
ws.receive({ type: 'pi_extension_ui', chat_id: 2, method: 'set_editor_text', text: 'wrong chat' });
assert.equal(uiEvents.length, 0);
api.selectPiWidgetChat(2);
assert.deepEqual(widgets.status.lines, ['second']);
ws.receive({ type: 'pi_extension_ui', chat_id: 2, method: 'set_editor_text', text: 'right chat' });
assert.equal(uiEvents[0].text, 'right chat');
ws.receive({ type: 'widget', chat_id: 2, key: 'status', lines: null });
assert.deepEqual(widgets, {});
unsubscribe();

// Escape must recover Pi's pending messages before sending abort.
const active = api.sendToAIChat({ message: 'working', chat_id: 1 });
await tick();
const cancelCount = () => ws.sent.filter(message => message.type === 'cancel').length;
const beforeCancel = cancelCount();
const interrupted = api.interruptPiWithQueue(1);
await tick();
const clearRequest = ws.sent.at(-1);
assert.equal(clearRequest.operation, 'clear_queue');
assert.equal(cancelCount(), beforeCancel);
ws.receive({ type: 'queue_result', id: clearRequest.id, ok: true, data: { steering: ['guide'], followUp: ['later'] } });
assert.deepEqual((await interrupted).data, { steering: ['guide'], followUp: ['later'] });
await active;
assert.equal(cancelCount(), beforeCancel + 1);

// A delayed queue acknowledgement cannot abort a newer turn.
const oldTurn = api.sendToAIChat({ message: 'old', chat_id: 1 });
await tick();
const lateInterrupt = api.interruptPiWithQueue(1);
await tick();
const lateId = ws.sent.at(-1).id;
ws.receive({ type: 'done' });
await oldTurn;
const newTurn = api.sendToAIChat({ message: 'new', chat_id: 2 });
await tick();
const previousCancelCount = cancelCount();
ws.receive({ type: 'queue_result', id: lateId, ok: true, data: { steering: [], followUp: [] } });
await lateInterrupt;
assert.equal(cancelCount(), previousCancelCount);
ws.receive({ type: 'done' });
await newTurn;
api.disconnectAIChat();
console.log('PI_SESSION_REQUESTS_OK');

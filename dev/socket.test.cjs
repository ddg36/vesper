// Run: node dev/socket.test.cjs
// Deterministic reconnection tests without contacting live Vesper sessions.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('ui/src/socket.ts', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
}}).outputText;

const sockets = [];
let reconnect = null;
class FakeSocket {
  static OPEN = 1;
  readyState = 0;
  sent = [];
  constructor(path) { this.path = path; sockets.push(this); }
  send(text) { this.sent.push(JSON.parse(text)); }
  open() { this.readyState = 1; this.onopen(); }
  close() { this.readyState = 3; this.onclose(); }
  reply(data) { this.onmessage({ data: JSON.stringify(data) }); }
}
class ApiError extends Error {
  constructor(code, detail) { super(detail ?? code); this.code = code; }
}
const exported = {};
const context = {
  module: { exports: exported }, exports: exported,
  require: id => { assert.equal(id, './api'); return { ApiError }; },
  location: { protocol: 'http:', host: 'localhost' }, WebSocket: FakeSocket,
  setTimeout: callback => { reconnect = callback; },
};
vm.runInNewContext(compiled, context);
const { ModuleSocket } = context.module.exports;

(async () => {
  const chat = new ModuleSocket('/api/ai-chat/ws');
  chat.connect();
  chat.on(event => { if (event.type === 'open') chat.send({type:'attach',chat_id:'chat-a'}); });
  const beforeOpen = chat.request({type:'pi',chat_id:'chat-a',command:{type:'get_state'}});
  chat.send({type:'attach',chat_id:'chat-that-closed-before-open'});
  chat.send({type:'detach',chat_id:'chat-that-closed-before-open'});
  sockets[0].open();
  assert.deepEqual(sockets[0].sent.map(m=>m.type), ['attach','pi'],
    'chat must reattach before queued commands on initial connection');
  sockets[0].reply({request_id: 1, type: 'pi_response', ok: true, data: {ok: true}});
  assert.equal((await beforeOpen).data.ok, true);

  const inFlight = chat.request({type:'pi',chat_id:'chat-a',command:{type:'prompt',message:'once'}});
  sockets[0].close();
  await assert.rejects(inFlight, error=>error.code==='ws.closed');
  assert.ok(reconnect, 'connection is scheduled to reconnect');
  reconnect();
  sockets[1].open();
  assert.deepEqual(sockets[1].sent.map(m=>m.type), ['attach'], 'rejected request must not be retried');

  sockets[1].close();
  reconnect(); // New socket, not yet open.
  const beforeReconnect = chat.request({type:'pi',chat_id:'chat-a',command:{type:'prompt',message:'never'}});
  sockets[2].close();
  await assert.rejects(beforeReconnect, error=>error.code==='ws.closed');
  assert.equal(chat.queue.length, 0);
  reconnect();
  sockets[3].open();
  assert.deepEqual(sockets[3].sent.map(m=>m.type), ['attach']);

  // Every actionable server error must correlate with exactly one pending call.
  const next = new ModuleSocket('/api/ai-chat/ws');
  next.connect();
  sockets[4].open();
  const invalid = next.request({type:'pi',chat_id:'missing',command:{type:'get_state'}});
  sockets[4].reply({type:'error',chat_id:'missing',request_id:1,error:'pi.not_attached',ok:false});
  await assert.rejects(invalid,error=>error.code==='pi.not_attached');
  assert.equal(next.pending.size, 0);

  console.log('WebSocket regression tests ok');
})().catch(error=>{console.error(error);process.exitCode=1});

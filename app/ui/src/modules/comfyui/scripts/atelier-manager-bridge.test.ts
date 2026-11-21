import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('./atelier-manager-bridge.ts', import.meta.url), 'utf8');
const virtual = { node_id: -2147483000, graph_id: 'vesper-atelier' };
const normal = { node_id: 44, graph_id: 'real-workflow' };
const url = 'http://localhost:7784/api/comfyui/atelier/manager/api/lm/';

function setup() {
  const calls: { path: string; body?: any }[] = [];
  const posted: any[] = [];
  const listeners = new Map<string, ((event: any) => void)[]>();
  const parent = {
    postMessage(message: any, origin: string) {
      posted.push(message);
      queueMicrotask(() => {
        for (const fn of listeners.get('message') || []) {
          fn({ source: parent, origin, data: {
            channel: message.channel, kind: 'ack', id: message.id, success: true,
          } });
        }
      });
    },
  };
  const window = {
    parent,
    fetch: async (input: string, init?: {body?: string}) => {
      calls.push({ path: input, body: init?.body && JSON.parse(init.body) });
      if (input.endsWith('/get-registry')) {
        return new Response(JSON.stringify({ success: true, data: {
          nodes: { 'real:44': { id: 44, graph_id: 'real-workflow',
            type: 0, capabilities: { supports_lora: false } } }, node_count: 1,
        } }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    },
    addEventListener(type: string, fn: (event: any) => void) {
      listeners.set(type, [...(listeners.get(type) || []), fn]);
    },
    removeEventListener(type: string, fn: (event: any) => void) {
      listeners.set(type, (listeners.get(type) || []).filter(item => item !== fn));
    },
  };
  vm.runInNewContext(source, {
    window, Response, Request, URL, location: { href: url, origin: 'http://localhost:7784' },
    setTimeout, clearTimeout, crypto: { randomUUID: () => 'request-1' },
  });
  return { window, calls, posted };
}

test('original registry keeps ComfyUI nodes and auto-detects Atelier receiver', async () => {
  const { window, calls } = setup();
  const result = await (await window.fetch(url+'get-registry')).json();
  assert.equal(result.success, true);
  assert.equal(result.data.node_count, 2);
  assert.equal(result.data.nodes['real:44'].id, 44);
  assert.equal(result.data.nodes['vesper-atelier:-2147483000'].capabilities.supports_lora, true);
  assert.equal(calls.length, 1);
});

test('Send to Workflow delivers the original syntax via the virtual receiver', async () => {
  const { window, calls, posted } = setup();
  const response = await window.fetch(url+'update-lora-code', {body: JSON.stringify({
    lora_code: '<lora:VidelPonyv2:0.8>', mode: 'append', node_ids: [virtual],
  })});
  assert.deepEqual(await response.json(), {success: true});
  assert.equal(calls.length, 0);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].lora_code, '<lora:VidelPonyv2:0.8>');
  assert.equal(posted[0].mode, 'append');
});

test('other real nodes still receive native Manager requests', async () => {
  const { window, calls, posted } = setup();
  const response = await window.fetch(url+'update-lora-code', {body: JSON.stringify({
    lora_code: '<lora:VidelPonyv2:0.8>', mode: 'replace', node_ids: [normal],
  })});
  assert.deepEqual(await response.json(), {success: true});
  assert.equal(calls.length, 1);
  assert.equal(posted.length, 0);
});

test('Send to All preserves native updates and also notifies Atelier', async () => {
  const { window, calls, posted } = setup();
  const response = await window.fetch(url+'update-lora-code', {body: JSON.stringify({
    lora_code: '<lora:VidelPonyv2:0.8>', mode: 'replace', node_ids: [virtual, normal],
  })});
  assert.deepEqual(await response.json(), {success: true});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.node_ids.length, 1);
  assert.equal(calls[0].body.node_ids[0].node_id, normal.node_id);
  assert.equal(posted.length, 1);
});

// Run against an immutable built release: node --test dev/bluegreen/integration.test.mjs
// This test never starts a backend on the public port or uses production data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProxy } from './proxy.mjs';
import { manifest, slot } from './release.mjs';

const id = process.env.VESPER_BG_TEST_RELEASE;
const sandboxPort = 7784;

if (!id) {
  test('integration is opt-in (set VESPER_BG_TEST_RELEASE)', { skip: true }, () => {});
} else {
  test('real Rust backend works behind isolated proxy', { timeout: 120000 }, async () => {
    assert.equal(manifest(id).supervised, true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vesper-bg-real-'));
    const stateFile = path.join(dir, 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ active: id, releases: { [id]: { port: sandboxPort } } }));
    let running = false;
    let proxy;
    try {
      slot('start', id, sandboxPort, 'sandbox');
      running = true;
      proxy = createProxy({ stateFile, port: 0 });
      const { port } = await proxy.listen();
      const base = `http://127.0.0.1:${port}`;
      const health = await fetch(base + '/health', { signal: AbortSignal.timeout(10000) });
      assert.equal(health.status, 200);
      assert.equal((await health.json()).status, 'ok');
      assert.match(health.headers.get('set-cookie') || '', /vesper_bg_release=/);
      const index = await fetch(base + '/', { signal: AbortSignal.timeout(10000) });
      assert.equal(index.status, 200);
      assert.match(index.headers.get('content-type') || '', /text\/html/);
      assert.match(await index.text(), /<html/i);
      const status = await (await fetch(base + '/__vesper/deploy/status')).json();
      assert.equal(status.active, id);
      assert.equal(status.releases[id].port, sandboxPort);
    } finally {
      if (proxy) await new Promise(resolve => proxy.server.close(resolve));
      if (running) slot('stop', id, sandboxPort, 'sandbox');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

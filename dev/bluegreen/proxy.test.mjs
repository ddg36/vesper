import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { createProxy, chooseRelease, validateState } from './proxy.mjs';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = server => new Promise(resolve => server.close(resolve));

test('state validation rejects non-local/prohibited release ports', () => {
  assert.throws(() => validateState({ active: 'bad/../../', releases: {} }));
  assert.throws(() => validateState({ active: 'one', releases: { one: { port: 70000 } } }));
  assert.throws(() => validateState({ active: 'one', releases: { one: { port: 7780 } } }));
  assert.throws(() => validateState({ active: 'one', releases: { one: { port: 7782 }, two: { port: 7782 } } }));
  assert.equal(chooseRelease({ active: 'new', releases: { old: {}, new: {} } },
    { cookie: 'vesper_bg_release=old' }, 'GET').id, 'old');
  assert.equal(chooseRelease({ active: 'new', releases: { old: {}, new: {} } },
    { cookie: 'vesper_bg_release=old', 'sec-fetch-mode': 'navigate', accept: 'text/html' }, 'GET').id, 'new');
  assert.equal(chooseRelease({ active: 'new', releases: { old: { draining: true }, new: {} } },
    { cookie: 'vesper_bg_release=old' }, 'GET').id, 'new');
  assert.throws(() => validateState({ active: 'old', releases: { old: { port: 7782, draining: true } } }));
});

test('HTTP requests are session-pinned, new clients change release, and existing WebSockets survive', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vesper-bg-'));
  const stateFile = path.join(dir, 'state.json');
  const backendSockets = new Set();
  const makeBackend = id => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': 'backend=' + id + '; Path=/' });
      res.end('response-' + id + ':' + req.url);
    });
    server.on('upgrade', (req, socket) => {
      backendSockets.add(socket);
      socket.on('close', () => backendSockets.delete(socket));
      const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
      socket.on('data', bytes => socket.write('echo-' + id + ':' + bytes.toString('utf8')));
    });
    return server;
  };
  const oldBackend = makeBackend('old');
  const newBackend = makeBackend('new');
  const oldPort = await listen(oldBackend);
  const newPort = await listen(newBackend);
  const state = active => ({ active, releases: { old: { port: oldPort }, new: { port: newPort } } });
  const save = active => {
    const temp = stateFile + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(state(active)));
    fs.renameSync(temp, stateFile);
  };
  save('old');
  const { server, listen: start } = createProxy({ stateFile, port: 0 });
  const { port } = await start();
  const url = 'http://127.0.0.1:' + port;
  let socket;
  try {
    const first = await fetch(url + '/api/foo');
    assert.equal(await first.text(), 'response-old:/api/foo');
    const cookies = first.headers.get('set-cookie');
    assert.match(cookies, /vesper_bg_release=old/);
    assert.match(cookies, /backend=old/);

    // Raw handshake exercises exactly the WebSocket upgrade proxy path;
    // backend's framed bytes aren't parsed or rewritten by the proxy.
    socket = net.connect(port, '127.0.0.1');
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
    });
    let received = '';
    socket.on('data', data => { received += data.toString('utf8'); });
    socket.write('GET /api/ws HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ZmFrZS1rZXktMTIzNDU2Nw==\r\nCookie: vesper_bg_release=old\r\n\r\n');
    for (let i = 0; i < 30 && !received.includes('\r\n\r\n'); i++) await new Promise(r => setTimeout(r, 20));
    assert.match(received, /101 Switching Protocols/);
    const statusBefore = await (await fetch(url + '/__vesper/deploy/status')).json();
    assert.equal(statusBefore.releases.old.websockets, 1);

    save('new');
    const fresh = await fetch(url + '/api/foo');
    assert.equal(await fresh.text(), 'response-new:/api/foo');
    const pinned = await fetch(url + '/api/foo', { headers: { cookie: 'vesper_bg_release=old' } });
    assert.equal(await pinned.text(), 'response-old:/api/foo');
    // Node fetch forcibly sets Sec-Fetch-Mode: cors, unlike real browser
    // navigation. Use a normal HTTP request to simulate an HTML navigation.
    const navigation = await new Promise((resolve, reject) => {
      http.get(url + '/', {
        headers: { cookie: 'vesper_bg_release=old', accept: 'text/html', 'sec-fetch-mode': 'navigate' },
      }, response => {
        let data = '';
        response.on('data', chunk => { data += chunk; });
        response.on('end', () => resolve(data));
        response.on('error', reject);
      }).on('error', reject);
    });
    assert.equal(navigation, 'response-new:/');

    socket.write('ping-after-promotion');
    for (let i = 0; i < 30 && !received.includes('echo-old:ping-after-promotion'); i++) {
      await new Promise(r => setTimeout(r, 20));
    }
    assert.match(received, /echo-old:ping-after-promotion/);
    const after = await (await fetch(url + '/__vesper/deploy/status')).json();
    assert.equal(after.active, 'new');
    assert.equal(after.releases.old.websockets, 1);

    const draining = state('new');
    draining.releases.old.draining = true;
    fs.writeFileSync(stateFile + '.tmp', JSON.stringify(draining));
    fs.renameSync(stateFile + '.tmp', stateFile);
    const rerouted = await fetch(url + '/api/foo', { headers: { cookie: 'vesper_bg_release=old' } });
    assert.equal(await rerouted.text(), 'response-new:/api/foo');
    assert.match(rerouted.headers.get('set-cookie'), /vesper_bg_release=new/);
    const drainingStatus = await (await fetch(url + '/__vesper/deploy/status')).json();
    assert.equal(drainingStatus.releases.old.draining, true);
    assert.equal(drainingStatus.releases.old.websockets, 1);
    socket.write('still-open-while-draining');
    for (let i = 0; i < 30 && !received.includes('echo-old:still-open-while-draining'); i++) {
      await new Promise(r => setTimeout(r, 20));
    }
    assert.match(received, /echo-old:still-open-while-draining/);
  } finally {
    socket?.destroy();
    for (const s of backendSockets) s.destroy();
    await close(server);
    await close(oldBackend);
    await close(newBackend);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

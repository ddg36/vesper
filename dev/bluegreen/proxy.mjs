// Stable loopback HTTP/WebSocket proxy for immutable Vesper Rust releases.
// The cookie pins a browser's REST and WebSocket traffic to its original
// release while it remains alive. Config updates are atomic and never close
// established sockets. Node built-ins only; no new dependencies.
import http from 'node:http';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const ID = /^[a-zA-Z0-9_-]{1,80}$/;
const COOKIE = 'vesper_bg_release';
const counters = new Map();
const getCounts = (id) => {
  if (!counters.has(id)) counters.set(id, { requests: 0, sockets: 0, lastAt: 0 });
  return counters.get(id);
};

export function validateState(state, publicPort = 7780) {
  if (!state || typeof state !== 'object' || Array.isArray(state) ||
      !ID.test(state.active ?? '') || !state.releases || typeof state.releases !== 'object') {
    throw Error('Invalid blue/green state');
  }
  const releases = {};
  const ports = new Set();
  for (const [id, config] of Object.entries(state.releases)) {
    if (!ID.test(id) || !Number.isInteger(config?.port) ||
        config.port < 1024 || config.port > 65535 || config.port === publicPort) {
      throw Error('Invalid release id or private port');
    }
    if (ports.has(config.port)) throw Error('Two releases cannot share a private port');
    ports.add(config.port);
    releases[id] = { port: config.port, draining: config.draining === true };
  }
  if (!releases[state.active] || releases[state.active].draining || Object.keys(releases).length > 8) throw Error('Missing active release, draining active release or too many releases');
  return { active: state.active, releases };
}

export function readState(file, publicPort = 7780) {
  if (fs.statSync(file).size > 128 * 1024) throw Error('Deployment state too large');
  return validateState(JSON.parse(fs.readFileSync(file, 'utf8')), publicPort);
}

export function chooseRelease(state, headers, method) {
  const name = String(headers.cookie || '').split(';').map(s => s.trim())
    .find(s => s.startsWith(COOKIE + '='));
  const previous = name?.slice(COOKIE.length + 1) || null;
  const navigation = method === 'GET' && headers['sec-fetch-mode'] === 'navigate'
    && String(headers.accept || '').includes('text/html');
  const id = !navigation && previous && state.releases[previous] && !state.releases[previous].draining ? previous : state.active;
  return { id, setCookie: id !== previous };
}

function responseHeaders(headers, id, setCookie) {
  const result = { ...headers, 'x-vesper-release': id };
  if (setCookie) {
    const cookie = COOKIE + '=' + id + '; Path=/; SameSite=Lax; HttpOnly';
    const original = result['set-cookie'];
    result['set-cookie'] = original ? [...(Array.isArray(original) ? original : [original]), cookie] : cookie;
  }
  return result;
}

function failResponse(res, code, text) {
  if (res.destroyed || res.headersSent) return;
  res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
}

export function createProxy({ stateFile, port = 7780, host = '127.0.0.1' }) {
  if (!stateFile) throw Error('State file is required');
  const lookup = () => readState(stateFile, port);
  const server = http.createServer((req, res) => {
    let state;
    try { state = lookup(); }
    catch (e) { failResponse(res, 503, 'Deployment state unavailable: ' + e.message); return; }

    if (req.url?.split('?')[0] === '/__vesper/deploy/status') {
      const releases = Object.fromEntries(Object.entries(state.releases).map(([id, config]) => {
        const c = getCounts(id);
        return [id, { port: config.port, draining: config.draining, http: c.requests, websockets: c.sockets, lastAt: c.lastAt }];
      }));
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ active: state.active, releases }));
      return;
    }

    const { id, setCookie } = chooseRelease(state, req.headers, req.method);
    const c = getCounts(id);
    c.requests++;
    c.lastAt = Date.now();
    let counted = true;
    const done = () => { if (counted) { c.requests--; counted = false; } };
    res.once('close', done);
    res.once('finish', done);

    const upstream = http.request({
      hostname: '127.0.0.1', port: state.releases[id].port, path: req.url,
      method: req.method, headers: { ...req.headers, host: '127.0.0.1:' + state.releases[id].port },
      agent: false,
    }, upstreamRes => {
      if (res.destroyed) { upstreamRes.destroy(); return; }
      res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders(upstreamRes.headers, id, setCookie));
      upstreamRes.pipe(res);
    });
    upstream.on('error', e => failResponse(res, 502, 'Release unavailable: ' + (e.code || e.message)));
    req.on('aborted', () => upstream.destroy());
    req.pipe(upstream);
  });

  // Preserve Upgrade handshakes and all frames; no browser reload needed.
  server.on('upgrade', (req, client, head) => {
    let state;
    try { state = lookup(); }
    catch { client.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); return; }

    const { id, setCookie } = chooseRelease(state, req.headers, req.method);
    const c = getCounts(id);
    c.lastAt = Date.now();
    const upstream = http.request({
      hostname: '127.0.0.1', port: state.releases[id].port, path: req.url,
      method: req.method, headers: { ...req.headers, host: '127.0.0.1:' + state.releases[id].port },
      agent: false,
    });
    let complete = false;
    upstream.on('upgrade', (resp, backend, backendHead) => {
      complete = true;
      c.sockets++;
      let open = true;
      const releaseCount = () => { if (open) { open = false; c.sockets--; } };
      client.once('close', releaseCount);
      backend.once('close', releaseCount);
      client.write('HTTP/1.1 ' + resp.statusCode + ' ' + (resp.statusMessage || 'Switching Protocols') + '\r\n');
      const headers = responseHeaders(resp.headers, id, setCookie);
      for (const [name, value] of Object.entries(headers)) {
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item !== undefined) client.write(name + ': ' + item + '\r\n');
        }
      }
      client.write('\r\n');
      if (head.length) backend.write(head);
      if (backendHead.length) client.write(backendHead);
      client.pipe(backend).pipe(client);
      client.on('error', () => backend.destroy());
      backend.on('error', () => client.destroy());
    });
    upstream.on('response', response => {
      complete = true;
      client.write('HTTP/1.1 ' + (response.statusCode ?? 502) + ' ' + (response.statusMessage || 'Error') + '\r\nConnection: close\r\n\r\n');
      response.pipe(client);
    });
    upstream.on('error', () => {
      if (!complete && !client.destroyed) client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
      client.destroy();
    });
    client.on('close', () => upstream.destroy());
    upstream.end();
  });
  return {
    server,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        resolve(server.address());
      });
    }),
  };
}

// Invoke explicitly from Windows: node proxy.mjs
const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  const proxy = createProxy({
    stateFile: process.env.VESPER_BG_STATE,
    port: Number(process.env.VESPER_BG_PORT || 7780),
  });
  proxy.listen()
    .then(address => console.log('Vesper blue/green proxy listening at ' + address.address + ':' + address.port))
    .catch(err => { console.error(err.message); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => proxy.server.close(() => process.exit(0)));
  }
}

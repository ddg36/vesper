// Vesper blue/green supervisor: never replaces a live process on :7780.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { build, manifest, rt, run, slot, valid } from './release.mjs';

const statePath = path.join(rt, 'state.json');
const rolePath = path.join(rt, 'active.txt');
const port = Number(process.env.VESPER_BG_PORT || 7780);
const slots = (process.env.VESPER_BG_SLOTS || '7782,7783').split(',').map(Number);
const testPort = Number(process.env.VESPER_BG_SANDBOX_PORT || 7784);
const [, , action, arg] = process.argv;
const confirmed = process.argv.includes('--confirmed-idle');
const load = () => JSON.parse(fs.readFileSync(statePath, 'utf8'));
function atomic(file, value) {
  const temp = file + '.new-' + process.pid;
  fs.writeFileSync(temp, value);
  fs.renameSync(temp, file);
}
const setRole = id => atomic(rolePath, id + '\n');
const setState = value => atomic(statePath, JSON.stringify(value, null, 2));
function occupied(target) {
  return new Promise(resolve => {
    const conn = net.connect({ host: '127.0.0.1', port: target });
    conn.setTimeout(850);
    conn.once('connect', () => { conn.destroy(); resolve(true); });
    conn.once('error', () => { conn.destroy(); resolve(false); });
    conn.once('timeout', () => { conn.destroy(); resolve(true); });
  });
}
async function status() {
  const r = await fetch('http://127.0.0.1:' + port + '/__vesper/deploy/status',
    { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw Error('Proxy not responding');
  const type = r.headers.get('content-type') || '';
  if (!type.includes('application/json')) throw Error('Port ' + port + ' is not managed by the blue/green proxy');
  const s = await r.json();
  if (!s?.active || !s.releases) throw Error('Unexpected proxy response');
  return s;
}
function verify(id) {
  if (!valid(id)) throw Error('Invalid id');
  slot('start', id, testPort, 'sandbox');
  try { slot('check', id, testPort, 'sandbox'); }
  finally { slot('stop', id, testPort, 'sandbox'); }
}
function compatible(old, next) {
  const a = manifest(old), b = manifest(next);
  if (!a.supervised || !b.supervised) throw Error('Rebuild Rust with supervised mode');
  if (a.migrations !== b.migrations) throw Error('Schema change requires maintenance migration; cannot hot deploy');
}
function requireIdle(s, id) {
  if (!confirmed) throw Error('Requires --confirmed-idle after checking no active Pi jobs');
  const release = s.releases[id];
  if (!release) throw Error('Release missing from proxy');
  if (release.websockets || release.http)
    throw Error('Live connections present; cannot retire release');
}
function checkStatusMatches(state, observed) {
  if (state.active !== observed.active) throw Error('Supervisor/proxy active releases disagree');
  for (const [id, release] of Object.entries(state.releases)) {
    if (observed.releases[id]?.port !== release.port) throw Error('Supervisor/proxy release slots disagree');
  }
}
async function startProxy() {
  try {
    const existing = await status();
    checkStatusMatches(load(), existing);
    return;
  } catch (e) {
    if (await occupied(port)) throw Error('Public port occupied by an unmanaged backend or unhealthy proxy: ' + e.message);
  }
  // A Windows listener conflicts with WSL2 localhost-forwarding reservations
  // even after the old WSL backend exits. Bind inside WSL and let WSL forward
  // 127.0.0.1:7780 to Windows; the Rust private slots already live there.
  run('wsl.exe', ['-d', process.env.VESPER_WSL_DISTRO || 'Debian', '--',
    'bash', './dev/bluegreen/proxy-wsl.sh', 'start']);
  const observed = await status();
  checkStatusMatches(load(), observed);
}
async function main() {
  if (slots.length !== 2 || ![port, slots[0], slots[1], testPort].every(p => Number.isInteger(p) && p >= 1024 && p <= 65535) ||
      new Set([port, slots[0], slots[1], testPort]).size !== 4) throw Error('Invalid port settings');
  if (action === 'build') return console.log('Built:', build(arg));
  if (action === 'snapshot-test') return console.log('Sandbox snapshot:', build(arg, true));
  if (action === 'verify') { verify(arg); return console.log('Sandbox verified:', arg); }
  if (action === 'status') return console.log(JSON.stringify(await status(), null, 2));
  if (action === 'install') {
    if (!valid(arg) || fs.existsSync(statePath)) throw Error('Invalid release or already installed');
    if (!confirmed || await occupied(7780) || await occupied(port)) {
      throw Error('First cutover refused: :7780 must be free and --confirmed-idle required');
    }
    if (!manifest(arg).supervised) throw Error('Build a supervised Rust release first');
    verify(arg);
    setRole(arg);
    slot('start', arg, slots[0]);
    setState({ active: arg, releases: { [arg]: { port: slots[0] } }, previous: null });
    await startProxy();
    return console.log('Proxy installed on :' + port);
  }
  if (action === 'promote' || action === 'rollback') {
    const s = load();
    checkStatusMatches(s, await status());
    const old = s.active;
    const next = action === 'rollback' ? s.previous : arg;
    if (!valid(next) || next === old) throw Error('Invalid new/previous release');
    compatible(old, next);
    const alreadyRunning = s.releases[next];
    const nextPort = alreadyRunning?.port ?? slots.find(p => !Object.values(s.releases).some(r => r.port === p));
    if (!nextPort) throw Error('Both slots occupied; drain and retire an inactive release before promoting');
    if (alreadyRunning) {
      slot('check', next, nextPort);
    } else {
      verify(next);
      slot('start', next, nextPort);
    }
    const updated = { active: next, releases: { ...s.releases, [next]: { port: nextPort, draining: false } }, previous: old };
    try {
      setRole(next);
      setState(updated);
      checkStatusMatches(updated, await status());
    } catch (e) {
      setRole(old); setState(s);
      if (!alreadyRunning) try { slot('stop', next, nextPort); } catch {}
      throw e;
    }
    return console.log('Activated ' + next + '; ' + old + ' remains available for existing HTTP/WS sessions and rollback');
  }
  if (action === 'retire') {
    const s = load();
    const observed = await status();
    checkStatusMatches(s, observed);
    if (!valid(arg) || arg === s.active || !s.releases[arg]) throw Error('Only an inactive managed release can be retired');
    // Stop assigning new HTTP/WS requests before checking counters; otherwise
    // a pinned browser can reconnect after the idle check and before stop.
    if (!s.releases[arg].draining) {
      setState({ ...s, releases: { ...s.releases, [arg]: { ...s.releases[arg], draining: true } } });
    }
    const drained = await status();
    requireIdle(drained, arg);
    // Proxy counters cannot detect autonomous Pi jobs. The operator must
    // confirm no Pi/terminal work remains before using --confirmed-idle.
    slot('stop', arg, s.releases[arg].port);
    const releases = { ...s.releases };
    delete releases[arg];
    setState({ ...s, releases, previous: s.previous === arg ? null : s.previous });
    return console.log('Retired inactive release ' + arg);
  }
  if (action === 'proxy-start') {
    const s = load();
    if (fs.readFileSync(rolePath, 'utf8').trim() !== s.active) {
      throw Error('Supervisor role and active release disagree; refusing automatic recovery');
    }
    // Restore only a release this supervisor owns, never cargo run or a
    // process listening on the public port.
    try { slot('check', s.active, s.releases[s.active].port); }
    catch { slot('start', s.active, s.releases[s.active].port); }
    await startProxy();
    return console.log('Restored managed proxy and active release');
  }
  throw Error('Commands: build ID | snapshot-test ID | verify ID | status | install ID --confirmed-idle | promote ID | rollback | retire ID --confirmed-idle | proxy-start');
}
async function locked() {
  if (action === 'status') return main();
  fs.mkdirSync(rt, { recursive: true });
  const lock = path.join(rt, 'deployment.lock');
  fs.mkdirSync(lock); // Fails rather than race another agent's deployment.
  try { await main(); }
  finally { fs.rmdirSync(lock); }
}
locked().catch(e => { console.error('Blue/green:', e.message); process.exitCode = 1; });

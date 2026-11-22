import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const background = read('background.js');
function section(start, end) {
  const from = background.indexOf(start);
  const to = background.indexOf(end, from);
  assert.ok(from >= 0 && to > from, 'missing worker section: ' + start);
  return background.slice(from, to);
}
const source = [
  section('const WORKSPACE_SURFACE_SETTING', 'const UI_VIEW_SETTING'),
  section('function _reloadSurfaces(', 'chrome.contextMenus.onClicked.addListener'),
  section('let _workspaceSurfaceCache', 'let _uiViewsCache'),
  section('async function restoreWorkspaceSurface(', 'function _clearExtWsKeepalive('),
].join('\n');
const surfaceKey = 'aurora_workspace_surface_local_v1';
const localKey = 'aurora_explicit_reload_local_v1';
const remoteKey = 'aurora_explicit_reload_v1';
const copy = data => JSON.parse(JSON.stringify(data));

function fixture({ online = false, writingLocal = true } = {}) {
  const local = new Map();
  const remote = new Map();
  const calls = [];
  const restores = [];
  const control = { deleteLocal: true, deleteRemote: true };
  let nextWorker = 0;
  let now = 1_000_000;
  const worker = () => vm.runInNewContext(
    source + '\n({ _armExplicitReload, _consumeExplicitReload, _loadWorkspaceSurface, _restoreWorkspaceOnBoot });',
    {
      AURORA: 'http://localhost:7779',
      Date: { now: () => now },
      crypto: { randomUUID: () => 'worker-' + ++nextWorker },
      AbortSignal,
      console: { warn() {} },
      chrome: { storage: { local: {
        async get(key) { return local.has(key) ? { [key]: copy(local.get(key)) } : {}; },
        async set(values) {
          if (!writingLocal) throw new Error('local storage unavailable');
          for (const [key, value] of Object.entries(values)) local.set(key, copy(value));
        },
        async remove(key) {
          if (!control.deleteLocal) throw new Error('local removal failed');
          local.delete(key);
        },
      } } },
      async _ensureToken() { return online ? 'fixture-only' : null; },
      _hdrs: () => ({}),
      async fetch(url, options) {
        const key = url.split('/').at(-1);
        const method = options.method || 'GET';
        calls.push([method, key]);
        if (!online) throw new Error('legacy Aurora unavailable');
        if (method === 'PUT') remote.set(key, JSON.parse(options.body).valor);
        if (method === 'DELETE' && control.deleteRemote) remote.delete(key);
        return { ok: method !== 'DELETE' || control.deleteRemote, json: async () => ({ valor: remote.get(key) }) };
      },
      _restoreNewtab: async activate => { restores.push(['newtab', activate]); },
      _restoreSidepanel: async reason => { restores.push(['sidepanel', reason]); },
    },
  );
  return { local, remote, calls, restores, control, worker, advance: ms => { now += ms; } };
}

{
  const f = fixture();
  f.local.set(surfaceKey, { open: true, open_surfaces: ['newtab', 'sidepanel', 'newtab', 'invalid'] });
  const first = f.worker();
  await first._armExplicitReload();
  assert.equal(f.calls.length, 0, 'local reload setup must not wait for legacy Aurora');
  assert.equal(await first._consumeExplicitReload(), null, 'the old worker cannot consume its own flag');
  f.local.set(surfaceKey, { open: false, open_surfaces: [] });
  const next = f.worker();
  const startup = next._restoreWorkspaceOnBoot('extension_installed');
  assert.equal(next._restoreWorkspaceOnBoot('worker_boot'), startup, 'parallel startup events share one restore');
  await startup;
  assert.deepEqual(f.restores, [['newtab', true], ['sidepanel', 'explicit_request']]);
  assert.equal(f.local.has(localKey), false, 'intent removed before surfaces are restored');
  assert.equal(f.calls.length, 0, 'explicit restore uses its captured list with legacy Aurora offline');
  await f.worker()._restoreWorkspaceOnBoot('worker_boot');
  assert.equal(f.restores.length, 2, 'a later worker cannot replay the reload');
}

{
  const f = fixture();
  f.local.set(surfaceKey, { open: false });
  await f.worker()._armExplicitReload();
  f.local.set(surfaceKey, { open: true, open_surfaces: ['newtab'] });
  await f.worker()._restoreWorkspaceOnBoot('worker_boot');
  assert.deepEqual(f.restores, [], 'a captured empty list does not reopen a stale snapshot');
  assert.equal(f.calls.length, 0, 'an empty captured list does not fetch workspace state');

  await f.worker()._armExplicitReload();
  f.advance(120_001);
  assert.equal(await f.worker()._consumeExplicitReload(), null, 'stale intent must expire');
  assert.equal(f.local.has(localKey), false);
}

{
  const f = fixture();
  f.local.set(surfaceKey, { open: true, preferred_surface: 'newtab' });
  await f.worker()._armExplicitReload();
  f.control.deleteLocal = false;
  assert.equal(await f.worker()._consumeExplicitReload(), null, 'a local intent is unusable until removed');
  f.control.deleteLocal = true;
  assert.deepEqual(copy(await f.worker()._consumeExplicitReload()).surfaces, ['newtab']);
  assert.equal(await f.worker()._consumeExplicitReload(), null);
}

{
  const f = fixture({ online: true, writingLocal: false });
  f.local.set(surfaceKey, { open: true, preferred_surface: 'sidepanel' });
  await f.worker()._armExplicitReload();
  assert.equal(f.local.has(localKey), false);
  assert.deepEqual(f.calls, [['PUT', remoteKey]]);
  f.control.deleteRemote = false;
  assert.equal(await f.worker()._consumeExplicitReload(), null, 'legacy restore also requires successful deletion');
  f.control.deleteRemote = true;
  assert.deepEqual(copy(await f.worker()._consumeExplicitReload()).surfaces, ['sidepanel']);
  assert.equal(await f.worker()._consumeExplicitReload(), null);
  assert.equal(f.remote.has(remoteKey), false);
}

{
  const f = fixture({ online: true });
  f.local.set(surfaceKey, { open: true, updated_at: 20 });
  f.remote.set('aurora_workspace_surface_v1', JSON.stringify({ open: false, updated_at: 10 }));
  assert.deepEqual(copy(await f.worker()._loadWorkspaceSurface(true)), { open: true, updated_at: 20 });
  await f.worker()._armExplicitReload();
  assert.equal(f.remote.has(remoteKey), false, 'a successful local write never mirrors the one-shot intent');
}

assert.doesNotMatch(background, /AURORA_AUTH_LOCAL|chrome\.storage\.local\.get\(\[AURORA_AUTH/);
for (const file of ['popup.js', 'sidepanel.js']) {
  assert.match(read(file), /AURORA_ARM_EXPLICIT_RELOAD[\s\S]{0,300}chrome\.runtime\.reload\(\)/,
    file + ' must persist the intent before reloading');
}

console.log('AURORA_EXPLICIT_RELOAD_RESTORE_OK');

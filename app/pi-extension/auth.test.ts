// Run: node --experimental-strip-types pi-extension/auth.test.ts
// Pi 0.74 AuthStorage and newer runtime use one browser-facing provider shape.
import assert from 'node:assert/strict';
import { piAuthRuntime, nativeAuth } from './auth.ts';

const credentials = new Map<string, { type: string; key?: string }>([['openai-codex', { type: 'oauth' }]]);
const storage = {
  getOAuthProviders: () => [{ id: 'openai-codex', name: 'ChatGPT Plus/Pro' }],
  list: () => [...credentials.keys()],
  get: (id: string) => credentials.get(id),
  set: (id: string, data: any) => credentials.set(id, data),
  logout: (id: string) => credentials.delete(id),
  login: async (id: string, callbacks: any) => { callbacks.onAuth({ url: 'https://example.com/authorize', instructions: 'Sign in' }); credentials.set(id, { type: 'oauth' }); },
};
const registry = {
  authStorage: storage,
  getAll: () => [{ provider: 'openai-codex' }, { provider: 'google' }],
  getProviderDisplayName: (id: string) => id,
};
const runtime = piAuthRuntime(undefined, registry);
assert.equal(runtime, piAuthRuntime(undefined, registry), 'stable adapter for auth-cancel');
const events: any[] = [];
const ui = { setStatus: (...values: any[]) => events.push(values) };
const info = await nativeAuth(runtime, { operation: 'list' }, ui);
assert.deepEqual(info.providers.find((p: any) => p.id === 'openai-codex'), {
  id: 'openai-codex', name: 'ChatGPT Plus/Pro', apiKey: false, oauth: true, stored: 'oauth',
});
assert.deepEqual(info.providers.find((p: any) => p.id === 'google'), {
  id: 'google', name: 'google', apiKey: true, oauth: false, stored: null,
});
// The credentials never appear in the response returned to Vesper.
assert.equal(JSON.stringify(info).includes('local-secret'), false);
const confirmUi = {
  setStatus: ui.setStatus,
  async input() { return 'local-secret'; },
};
const login = await nativeAuth(runtime, { operation: 'login', provider: 'google', authType: 'api_key' }, confirmUi);
assert.equal(credentials.get('google')?.key, 'local-secret');
assert.equal(login.providers.find((p: any) => p.id === 'google')?.stored, 'api_key');
assert.equal(JSON.stringify(login).includes('local-secret'), false);
await nativeAuth(runtime, { operation: 'logout', provider: 'google' }, ui);
assert.equal(credentials.has('google'), false);
assert.equal(credentials.has('openai-codex'), true);
const newRuntime = { getProviders() { return [{ id: 'openai-codex', name: 'Codex', auth: { oauth: true } }]; }, async listCredentials() { return []; }, async login() {} };
assert.equal(piAuthRuntime(newRuntime, registry), newRuntime, 'modern runtime is not wrapped');
console.log('Pi provider login/list/logout compatibility OK');

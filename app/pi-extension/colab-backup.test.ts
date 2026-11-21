// Run: node --experimental-strip-types pi-extension/colab-backup.test.ts
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { colabBackupAction, COLAB_PROVIDER, normalizeColabEndpoint } from './colab-backup.ts';

const folder = await mkdtemp(join(tmpdir(), 'vesper-colab-backup-test-'));
const server = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ object: 'list', data: [{ id: '/content/models/Qwen3.8-27B-UD-Q4_K_M.gguf' }] }));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Missing mock port');
const url = `http://127.0.0.1:${address.port}/v1`;
const modelsFile = join(folder, 'models.json');
let refreshes = 0;
const registry = { async refresh() { refreshes++; }, async getApiKeyForProvider() { return undefined; } };

try {
  await writeFile(modelsFile, JSON.stringify({ providers: {
    'pc-llama': { baseUrl: 'http://192.168.100.7:8080/v1', api: 'openai-completions', models: [{ id: 'original' }] },
    'openai-codex': { models: [{ id: 'gpt-6.1-terra' }] },
  } }));
  assert.equal(normalizeColabEndpoint(`http://127.0.0.1:${address.port}`), url);
  assert.equal(normalizeColabEndpoint('https://example.org/v1/'), 'https://example.org/v1');
  for (const unsafe of [
    'http://example.org/v1',
    'https://name:password@example.org/v1',
    'https://example.org/v1?key=secret',
    'https://example.org/private/v1',
    'file:///tmp/test',
  ]) {
    assert.throws(() => normalizeColabEndpoint(unsafe));
  }
  const initial = await colabBackupAction(folder, { operation: 'status' }, registry);
  assert.equal(initial.registered, false);
  assert.equal(initial.state, 'not_configured');
  const saved = await colabBackupAction(folder, { operation: 'save', endpoint: url }, registry);
  assert.equal(saved.configured, true);
  assert.equal(saved.registered, false);
  let d = JSON.parse(await readFile(modelsFile, 'utf8'));
  assert.equal(d.providers[COLAB_PROVIDER], undefined, 'saving an address must not register a model');
  const checked = await colabBackupAction(folder, { operation: 'test' }, registry);
  assert.equal(checked.state, 'online');
  assert.equal(checked.registered, false);
  const enabled = await colabBackupAction(folder, { operation: 'activate' }, registry);
  assert.equal(enabled.registered, true);
  assert.equal(enabled.state, 'online');
  assert.ok(enabled.modelId?.includes('Qwen3.8-27B'));
  assert.equal(refreshes, 1);
  d = JSON.parse(await readFile(modelsFile, 'utf8'));
  assert.equal(d.providers['pc-llama'].models[0].id, 'original');
  assert.equal(d.providers['openai-codex'].models[0].id, 'gpt-6.1-terra');
  assert.equal(d.providers[COLAB_PROVIDER].api, 'openai-completions');
  assert.equal(d.providers[COLAB_PROVIDER].baseUrl, url);
  assert.equal(d.providers[COLAB_PROVIDER].models[0].contextWindow, 8192);
  await assert.rejects(
    colabBackupAction(folder, { operation: 'save', endpoint: 'https://other.example/v1' }, registry),
    /colab.deactivate_before_edit/,
  );
  assert.equal((await colabBackupAction(folder, { operation: 'status' }, registry)).endpoint, url);
  const disabled = await colabBackupAction(folder, { operation: 'deactivate' }, registry);
  assert.equal(disabled.registered, false);
  assert.equal(refreshes, 2);
  d = JSON.parse(await readFile(modelsFile, 'utf8'));
  assert.equal(d.providers[COLAB_PROVIDER], undefined);
  assert.equal(d.providers['pc-llama'].models[0].id, 'original');
  assert.equal(d.providers['openai-codex'].models[0].id, 'gpt-6.1-terra');
  assert.equal((await colabBackupAction(folder, { operation: 'status' }, registry)).configured, true);
  console.log('Colab backup: URL validation, offline state, enable, disable, isolation OK');
} finally {
  server.close();
  await rm(folder, { recursive: true, force: true });
}

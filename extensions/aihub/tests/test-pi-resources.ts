import assert from 'node:assert/strict';
import { nativeResources } from '../../pi/aurora-resources.ts';

const resolved = {
  extensions: [{ path: '/home/test/.pi/agent/extensions/a.ts', enabled: true,
    metadata: { source: 'auto', scope: 'user', origin: 'top-level', baseDir: '/home/test/.pi/agent' } }],
  skills: [{ path: '/home/test/.pi/agent/npm/pkg/skills/demo/SKILL.md', enabled: true,
    metadata: { source: 'pkg', scope: 'user', origin: 'package', baseDir: '/home/test/.pi/agent/npm/pkg' } }],
  prompts: [], themes: [],
};
const packageCalls: any[] = [];
class PackageManager {
  async resolve(onMissing: any) { assert.equal(await onMissing('missing'), 'skip'); return resolved; }
  listConfiguredPackages() { return [{ source: 'pkg', scope: 'user', filtered: false }]; }
  async installAndPersist(source: string, options: unknown) { packageCalls.push(['install', source, options]); }
  async removeAndPersist(source: string, options: unknown) { packageCalls.push(['remove', source, options]); }
  async update(source: string) { packageCalls.push(['update', source]); }
}
const writes: any[] = [];
const settings: any = {
  getGlobalSettings: () => ({ extensions: [], packages: ['pkg'] }),
  getProjectSettings: () => ({}),
  setExtensionPaths: (value: string[]) => writes.push(['extensions', value]),
  setPackages: (value: unknown[]) => writes.push(['packages', value]),
  isProjectTrusted: () => true,
  flush: async () => writes.push(['flush']),
};
const list = await nativeResources(settings, PackageManager, '/work', '/home/test/.pi/agent');
assert.equal(list.resources.length, 2);
assert.equal(list.packages[0].source, 'pkg');
await nativeResources(settings, PackageManager, '/work', '/home/test/.pi/agent', {
  key: list.resources[0].key, enabled: false,
});
assert.deepEqual(writes, [['extensions', ['-extensions/a.ts']], ['flush']]);
writes.length = 0;
await nativeResources(settings, PackageManager, '/work', '/home/test/.pi/agent', {
  key: list.resources[1].key, enabled: false,
});
assert.deepEqual(writes, [['packages', [{ source: 'pkg', skills: ['-skills/demo/SKILL.md'] }]], ['flush']]);
await assert.rejects(nativeResources(settings, PackageManager, '/work', '/home/test/.pi/agent', {
  key: 'unknown', enabled: true,
}), /ya no está disponible/);
await nativeResources(settings, PackageManager, '/work', '/home/test/.pi/agent', undefined,
  { operation: 'install', source: 'demo', local: true });
await nativeResources(settings, PackageManager, '/work', '/home/test/.pi/agent', undefined,
  { operation: 'update', source: 'pkg' });
assert.deepEqual(packageCalls, [['install', 'demo', { local: true }], ['update', 'pkg']]);
await assert.rejects(nativeResources({ ...settings, isProjectTrusted: () => false }, PackageManager,
  '/work', '/home/test/.pi/agent', undefined, { operation: 'install', source: 'demo', local: true }), /no es de confianza/);
console.log('PI_NATIVE_RESOURCES_OK');

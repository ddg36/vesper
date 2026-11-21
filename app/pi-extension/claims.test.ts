// Run: node --experimental-strip-types pi-extension/claims.test.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FILE, installClaims, matches, ownerOf, rootOf } from './claims.ts';

assert.ok(matches('ui/src/modules/ai-chat/view/characters/**', 'ui/src/modules/ai-chat/view/characters/Cast.tsx'));
assert.ok(matches('ui/src/modules/ai-chat/view/characters/', 'ui/src/modules/ai-chat/view/characters/x/y.tsx'), 'a folder');
assert.ok(matches('crate/src/*.rs', 'crate/src/main.rs') && !matches('crate/src/*.rs', 'crate/src/api/mod.rs'), 'one level');
assert.ok(matches('./ui/src/App.tsx', 'ui/src/App.tsx') && !matches('ui/src/App.tsx', 'ui/src/App.tsx.bak'), 'a file');

const root = mkdtempSync(join(tmpdir(), 'claims-'));
mkdirSync(join(root, 'ui', 'chat'), { recursive: true });
const now = Date.now();
writeFileSync(join(root, FILE), JSON.stringify([
  { agent: 'claude', paths: ['ui/chat/**'], note: 'characters', since: now, until: now + 60_000 },
  { agent: 'claude', paths: ['old/**'], note: '', since: now - 9e6, until: now - 1 },
  { agent: 'pi', paths: ['mine/**'], note: '', since: now, until: now + 60_000 },
]));
assert.equal(rootOf(join(root, 'ui', 'chat', 'View.tsx')), root);
assert.equal(ownerOf(join(root, 'ui', 'chat', 'View.tsx'))?.agent, 'claude');
assert.equal(ownerOf(join(root, 'old', 'x.ts')), null, 'a lapsed claim');
assert.equal(ownerOf(join(root, 'mine', 'x.ts')), null, 'its own claims never stop it');
assert.equal(ownerOf(join(root, 'ui', 'other.ts')), null);

let handler: any;
installClaims({ on: (_: string, h: any) => (handler = h) });
const blocked = await handler({ toolName: 'edit', input: { path: 'ui/chat/View.tsx' } }, { cwd: root });
assert.equal(blocked.block, true);
assert.match(blocked.reason, /claude: characters/);
assert.equal(await handler({ toolName: 'read', input: { path: 'ui/chat/View.tsx' } }, { cwd: root }), undefined, 'reading is fine');
assert.equal(await handler({ toolName: 'write', input: { path: 'ui/free.ts' } }, { cwd: root }), undefined);
console.log('claims ok');

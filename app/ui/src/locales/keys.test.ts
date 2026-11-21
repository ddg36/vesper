// Every English key has its Spanish text, and every key the code names
// literally — t('a.b') — exists (a prefix like t('kind.' + name) is not a key). Spanish may hold more: slash.* translates
// Pi's own command descriptions, which English shows as Pi wrote them.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const ui = join(here, '..', '..');
const en: Record<string, string> = JSON.parse(readFileSync(join(here, 'en.json'), 'utf8'));
const es: Record<string, string> = JSON.parse(readFileSync(join(here, 'es.json'), 'utf8'));

// A key written twice keeps only its last text (JSON.parse says nothing): each once.
for (const lang of ['en', 'es']) {
  const keys = [...readFileSync(join(here, `${lang}.json`), 'utf8').matchAll(/^\s*"([^"]+)":/gm)].map(m => m[1]);
  assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), [], `${lang}.json: keys written twice`);
}

const untranslated = Object.keys(en).filter(k => !es[k]?.trim());
assert.deepEqual(untranslated, [], 'English keys without Spanish text');

const missing: string[] = [];
const walk = (dir: string) => {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, f.name);
    if (f.isDirectory()) { if (f.name !== 'node_modules') walk(path); continue; }
    if (!/\.tsx?$/.test(f.name) || f.name.endsWith('.test.ts')) continue;
    const source = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, key] of source.matchAll(/\bt\('([\w.-]+)'\s*(?=[,)])/g)) if (!(key in en)) missing.push(`${key} (${path.slice(ui.length + 1)})`);
  }
};
walk(join(ui, 'src'));
walk(join(ui, 'components'));
assert.deepEqual(missing, [], 'keys named in the code but not in en.json');
console.log('locale keys ok');

// Every error code the backend or vesper's Pi extension can hand the UI has
// its text in each locale (errorText shows `error.<code>`, or the raw code).
// DEBT lists the codes still without one: a new code must come translated,
// and a translated one leaves the list, so it only shrinks.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const walk = (dir: string, ext: RegExp): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (['node_modules', 'target'].includes(e.name) ? [] : walk(join(dir, e.name), ext)) : ext.test(e.name) && !e.name.includes('test') ? [join(dir, e.name)] : []);

const codes = new Set<string>();
for (const f of walk(join(ROOT, 'pi-extension'), /\.ts$/)) for (const m of readFileSync(f, 'utf8').matchAll(/new Error\('([a-z_-]+\.[a-z_.-]+)'\)/g)) codes.add(m[1]);
for (const f of walk(join(ROOT, 'crate/src'), /\.rs$/)) {
  const s = readFileSync(f, 'utf8');
  for (const m of s.matchAll(/#\[error\("([a-z_]+\.[a-z_.]+)[:"]/g)) codes.add(m[1]);
  for (const m of s.matchAll(/ApiError::new\([^,]+,\s*"([a-z_]+\.[a-z_.]+)"/g)) codes.add(m[1]);
}

const DEBT = new Set(readFileSync(new URL('./errors.debt.txt', import.meta.url), 'utf8').split(/\s+/).filter(Boolean));
for (const locale of ['en', 'es']) {
  const texts = JSON.parse(readFileSync(new URL(`./${locale}.json`, import.meta.url), 'utf8'));
  const missing = [...codes].filter(c => !texts[`error.${c}`] && !DEBT.has(c));
  assert.deepEqual(missing, [], `${locale}.json lacks error.<code> for new codes`);
  const paid = [...DEBT].filter(c => texts[`error.${c}`]);
  assert.deepEqual(paid, [], `${locale}.json translates these now: remove them from errors.debt.txt`);
}
console.log(`errors ok (${codes.size} codes, ${DEBT.size} still untranslated)`);

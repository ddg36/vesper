import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..', '..', '..');
const external = /(@import\s*(url\()?|url\()\s*['"]?https?:\/\//;

const css = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  if (name === 'node_modules') return [];
  const path = join(dir, name);
  return statSync(path).isDirectory() ? css(path) : name.endsWith('.css') ? [path] : [];
});

const offenders = css(root).filter(file => external.test(readFileSync(file, 'utf8')));
assert.deepEqual(offenders, [], 'the UI must not load fonts or styles from the internet: self-host them');

assert.ok(statSync(join(import.meta.dirname, 'inter-latin.woff2')).size > 10_000, 'Inter ships with the UI');
console.log('no external css ok');

const literal = /font-family:\s*(?=\S)(?!var\(|inherit|initial|unset|['"]?(Inter|JetBrains Mono)['"]?;)[^;{}]+;/;
// The drawing board's text editor matches the text it exports (an SVG saved as an image cannot read the page's fonts): system-ui in both, on purpose.
const SAME_AS_EXPORT = 'src/modules/ui-studio/view/ui-studio.css';
const bypass = css(root)
  .map(file => ({ file, path: relative(root, file).replaceAll('\\', '/') }))
  .filter(({ file, path }) => !path.includes('/demo') && !path.includes('/fonts/') && path !== SAME_AS_EXPORT && literal.test(readFileSync(file, 'utf8')))
  .map(({ path }) => path);
assert.deepEqual(bypass, [], 'text uses --vesper-font-sans / --vesper-font-mono, never a literal font stack');
console.log('font tokens ok');

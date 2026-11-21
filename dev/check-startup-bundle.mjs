// Inspect the actual static import graph, not just the entry chunk's size.
// Usage: node dev/check-startup-bundle.mjs tmp/build/ui [--baseline]
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseAst } from 'rollup/parseAst';

const directory = resolve(process.argv[2] || 'tmp/build/ui');
const html = readFileSync(resolve(directory, 'index.html'), 'utf8');
const entry = html.match(/<script\b[^>]*\bsrc="([^"]+\.js)"/)?.[1];
if (!entry) throw new Error('Built index.html has no JavaScript entry');
const seen = new Set();
function visit(path) {
  if (seen.has(path)) return;
  seen.add(path);
  const source = readFileSync(path, 'utf8');
  for (const statement of parseAst(source).body) {
    if (!['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(statement.type)) continue;
    const specifier = statement.source?.value;
    if (typeof specifier !== 'string' || !specifier.startsWith('.')) continue;
    visit(resolve(dirname(path), specifier));
  }
}
visit(resolve(directory, entry.replace(/^\//, '')));
const files = [...seen].map(path => ({
  file: relative(directory, path).replaceAll('\\', '/'),
  bytes: statSync(path).size,
  gzipBytes: gzipSync(readFileSync(path)).length,
}));
const report = {
  files,
  bytes: files.reduce((sum, f) => sum + f.bytes, 0),
  gzipBytes: files.reduce((sum, f) => sum + f.gzipBytes, 0),
};
writeFileSync(resolve(directory, 'startup-bundle.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (!process.argv.includes('--baseline') && files.some(f => /vendor-(mermaid|elk|cytoscape|terminal|pdf|audio-stretch)|ImageLightbox-/.test(f.file))) {
  throw new Error('An optional feature vendor is being loaded eagerly');
}

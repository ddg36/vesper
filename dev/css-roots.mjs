// A CSS class that starts rules in two modules is one module's style leaking into the other
// (.vesper-studio once was both the chat's studio and the UI Studio). Each module's CSS keeps
// its own prefix (docs/ARCHITECTURE.md). Usage: node dev/css-roots.mjs (exit 1 on a clash).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'ui', 'src');
const files = fs.readdirSync(root, { recursive: true }).filter(f => String(f).endsWith('.css')).map(f => path.join(root, String(f)));
const owner = file => {
  const rel = path.relative(root, file).split(path.sep);
  return rel[0] === 'modules' ? `modules/${rel[1]}` : rel.length > 1 ? rel[0] : 'shell';
};
const roots = new Map();
for (const file of files) {
  const css = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // Selectors before a block, not inside @media/@keyframes headers.
  for (const [, selectors] of css.matchAll(/([^{}@;]+)\{/g)) {
    for (const sel of selectors.split(',')) {
      const first = /^\s*\.([a-zA-Z0-9_-]+)/.exec(sel)?.[1];
      if (!first) continue;
      if (!roots.has(first)) roots.set(first, new Map());
      roots.get(first).set(owner(file), path.relative(root, file));
    }
  }
}
const clashes = [...roots].filter(([, by]) => by.size > 1);
for (const [cls, by] of clashes) console.log(`.${cls}: ${[...by.values()].join(' · ')}`);
console.log(clashes.length ? `${clashes.length} classes start rules in more than one module` : 'css roots ok');
process.exit(clashes.length ? 1 : 0);

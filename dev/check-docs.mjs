// A doc nothing links to is a doc nobody reads. A 607-line module plan sat
// seven folders deep inside docs/musics/ for a whole session, holding the
// design of a feature that was being rebuilt from memory at the time. This
// finds that: markdown under docs/ that no other doc points at, and the tab
// table in ARCHITECTURE.md disagreeing with what the repo really holds.
// Usage: node dev/check-docs.mjs (exit 1 on a find).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = path.join(repo, 'docs');
const rel = file => path.relative(repo, file).split(path.sep).join('/');

const walk = (dir, keep) =>
  fs.readdirSync(dir, { recursive: true }).map(String).map(f => path.join(dir, f)).filter(keep);

// template/ is a skeleton to copy for sketching, archive/ is parked on purpose:
// neither is meant to be linked from anywhere.
const SKIP = ['docs/template/', 'docs/archive/'];
// Read without being pointed at: the boards a person or an agent opens first.
const ENTRY = new Set(['docs/README.md', 'docs/ARCHITECTURE.md', 'docs/vesper_core.md', 'docs/ideas.md']);

const markdown = walk(docs, f => f.endsWith('.md') && fs.statSync(f).isFile()).filter(f => !SKIP.some(s => rel(f).startsWith(s)));
const sources = [
  ...walk(docs, f => f.endsWith('.md') && fs.statSync(f).isFile()),
  ...['README.md', 'CLAUDE.md', 'AGENTS.md', 'Makefile'].map(f => path.join(repo, f)).filter(fs.existsSync),
];
const problems = [];

// 1. Orphans. A doc is reached when another file names it: a link, a path, or a
//    sentence. A README is cited with its folder, since every module has one,
//    and the citation is usually relative — so the last folder is the needle.
for (const file of markdown) {
  if (ENTRY.has(rel(file))) continue;
  const needle = path.basename(file) === 'README.md' ? `${path.basename(path.dirname(file))}/README.md` : path.basename(file);
  const reached = sources.some(f => f !== file && fs.readFileSync(f, 'utf8').includes(needle));
  if (!reached) {
    const lines = fs.readFileSync(file, 'utf8').split('\n').length;
    problems.push(`orphan: ${rel(file)} — ${lines} lines, nothing links to it`);
  }
}

// 2. The tab table against the repo. ARCHITECTURE.md calls itself the single
//    source of truth, so it is checked rather than trusted. A tab counts as
//    real when the binary loads a feature for it or it has a UI module —
//    detective-tokens is a tab with no backend at all, and that is fine.
const registry = path.join(repo, 'app', 'crate', 'src', 'features', 'mod.rs');
const arch = path.join(docs, 'ARCHITECTURE.md');
if (fs.existsSync(registry) && fs.existsSync(arch)) {
  const loaded = new Set(
    [...fs.readFileSync(registry, 'utf8').matchAll(/try_load_feature\((\w+)(?:::\w+)*::/g)].map(m => m[1].replace(/_/g, '-')),
  );
  const modules = path.join(repo, 'app', 'ui', 'src', 'modules');
  const hasUi = tab => fs.existsSync(path.join(modules, tab));
  for (const [, tab, status] of fs.readFileSync(arch, 'utf8').matchAll(/^\| ([a-z][a-z0-9-]*) \| ([^|]+)\|/gm)) {
    const says = status.trim();
    const real = loaded.has(tab) || hasUi(tab);
    // Asymmetric on purpose: a placeholder tab does have a UI module holding
    // its placeholder view, so only a loaded feature proves it is more than
    // that. The other way round, a UI module is enough — a tab can be built
    // with no backend at all.
    if (loaded.has(tab) && says === 'placeholder') problems.push(`stale: ARCHITECTURE.md calls ${tab} a placeholder, but features/mod.rs loads it`);
    if (!real && says.startsWith('built')) problems.push(`stale: ARCHITECTURE.md calls ${tab} built, but the repo has neither a feature nor a module for it`);
  }
}

for (const line of problems) console.log(line);
console.log(problems.length ? `${problems.length} doc problems` : 'docs ok');
process.exit(problems.length ? 1 : 0);

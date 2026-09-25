// Blueprints: a view's variant kept as edits, never as a copy. A blueprint
// (`ui/blueprints/<name>.json`) is a list of exact text replacements on
// files under ui/ — the same shape as an agent's Edit. Opening a page with
// `?bp=<name>` serves those files with the edits applied in memory (every
// import below it carries the query, so the whole page sees the variant
// and the app outside stays untouched). "I like it" applies the same edits
// to the real files: what was seen is exactly what lands. An edit whose
// `old` text is gone or no longer unique is a conflict, never a guess.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';

export interface Edit { file: string; old: string; new: string }
export interface Blueprint { title?: string; about?: string; page?: string; edits: Edit[] }

const ROOT = resolve(import.meta.dirname, '..');
export const BLUEPRINTS = resolve(ROOT, 'ui', 'blueprints');
const NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The blueprint's edits for one file applied in order; an edit that does
 *  not match exactly once is reported, not applied. */
export function applyEdits(code: string, file: string, edits: Edit[]): { code: string; conflicts: string[] } {
  const conflicts: string[] = [];
  edits.forEach((edit, i) => {
    if (edit.file !== file) return;
    const count = edit.old ? code.split(edit.old).length - 1 : 0;
    if (count !== 1) {
      conflicts.push(`edit ${i + 1} on ${file}: its old text ${count ? `appears ${count} times` : 'is not there any more'}`);
      return;
    }
    code = code.replace(edit.old, () => edit.new);
  });
  return { code, conflicts };
}

/** Relative and `/ui/` imports carry `bp=<name>`, so every file the page
 *  loads through them is served as the blueprint sees it. Packages stay
 *  shared (one preact). */
export function carryBlueprint(code: string, name: string): string {
  return code.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])((?:\.{1,2}\/|\/ui\/)[^'"]+)\2/g,
    (_, lead, quote, spec) => `${lead}${quote}${spec}${spec.includes('?') ? '&' : '?'}bp=${name}${quote}`);
}

export function readBlueprint(name: string): Blueprint {
  if (!NAME.test(name)) throw new Error(`blueprint name "${name}": lowercase letters, digits and dashes only`);
  const path = resolve(BLUEPRINTS, `${name}.json`);
  if (!existsSync(path)) throw new Error(`blueprint "${name}" not found in ui/blueprints/`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

export const APPLIED = resolve(BLUEPRINTS, 'applied');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

export interface Outcome { ok: boolean; message: string }

function planned(name: string) {
  const bp = readBlueprint(name);
  const files = [...new Set(bp.edits.map(e => e.file))];
  const results = files.map(file => {
    if (!file.startsWith('ui/') || file.includes('..')) return { file, before: '', code: '', conflicts: [`${file}: only files under ui/`] };
    const before = readFileSync(resolve(ROOT, file), 'utf8');
    return { file, before, ...applyEdits(before, file, bp.edits) };
  });
  return { bp, files, results, conflicts: results.flatMap(r => r.conflicts) };
}

/** Would the blueprint apply to the files as they are now? */
export function checkBlueprint(name: string): Outcome {
  const { bp, files, conflicts } = planned(name);
  return conflicts.length
    ? { ok: false, message: `blueprint "${name}" does not apply:\n  ${conflicts.join('\n  ')}` }
    : { ok: true, message: `blueprint "${name}": ${bp.edits.length} edits apply cleanly to ${files.length} file(s)` };
}

/** "I like it": the edits land on the real files, all or nothing. The
 *  blueprint moves to applied/ next to its revert: each file as it was,
 *  and a hash of how apply left it (inverse edits would not do: a deletion
 *  leaves no text to anchor on). */
export function applyBlueprint(name: string): Outcome {
  const { files, results, conflicts } = planned(name);
  if (conflicts.length) return { ok: false, message: `blueprint "${name}" does not apply:\n  ${conflicts.join('\n  ')}` };
  mkdirSync(APPLIED, { recursive: true });
  const snapshot = results.map(r => ({ file: r.file, before: r.before, after: sha(r.code) }));
  writeFileSync(resolve(APPLIED, `${name}.revert.json`), `${JSON.stringify({ files: snapshot }, null, 2)}\n`);
  for (const r of results) writeFileSync(resolve(ROOT, r.file), r.code);
  renameSync(resolve(BLUEPRINTS, `${name}.json`), resolve(APPLIED, `${name}.json`));
  return { ok: true, message: `applied "${name}" to ${files.join(', ')}` };
}

/** Undo an apply, only while every file is still exactly what apply left. */
export function revertBlueprint(name: string): Outcome {
  if (!NAME.test(name)) return { ok: false, message: `bad blueprint name "${name}"` };
  const path = resolve(APPLIED, `${name}.revert.json`);
  if (!existsSync(path)) return { ok: false, message: `no applied blueprint "${name}" to revert` };
  const snapshot: { file: string; before: string; after: string }[] = JSON.parse(readFileSync(path, 'utf8')).files;
  const changed = snapshot.filter(f => sha(readFileSync(resolve(ROOT, f.file), 'utf8')) !== f.after).map(f => f.file);
  if (changed.length) return { ok: false, message: `cannot revert "${name}": changed since it was applied:\n  ${changed.join('\n  ')}` };
  for (const f of snapshot) writeFileSync(resolve(ROOT, f.file), f.before);
  unlinkSync(path);
  renameSync(resolve(APPLIED, `${name}.json`), resolve(BLUEPRINTS, `${name}.json`));
  return { ok: true, message: `reverted "${name}" in ${snapshot.map(f => f.file).join(', ')}` };
}

const DEV_ORIGINS = ['http://localhost:1420', 'http://127.0.0.1:1420'];

const nameOf = (id: string) => new URLSearchParams(id.split('?')[1] ?? '').get('bp');

export function blueprints(): Plugin {
  return {
    name: 'vesper-blueprints',
    apply: 'serve',
    // Before preact / esbuild / css: the edits apply to the source as written.
    enforce: 'pre',
    transformIndexHtml: {
      // Before Vite pulls inline scripts out of the page.
      order: 'pre',
      handler(html, ctx) {
      const name = new URL(ctx.originalUrl ?? '/', 'http://x').searchParams.get('bp');
      if (!name) return html;
      readBlueprint(name);
      // Not the inline import: Vite turns it into one module id shared by
      // every copy of the page, so the first page loaded would win.
      const entry = `/@fs/${resolve(ROOT, 'ui', 'src', 'main.tsx').replace(/^\//, '')}?bp=${name}`;
      return html.replace(/<script type="module">\s*import '\/ui\/src\/main\.tsx';\s*<\/script>/, `<script type="module" src="${entry}"></script>`);
      },
    },
    transform(code, id) {
      const name = nameOf(id);
      if (!name) return;
      const file = relative(ROOT, id.split('?')[0]).split(sep).join('/');
      if (!file.startsWith('ui/')) return;
      const applied = applyEdits(code, file, readBlueprint(name).edits);
      if (applied.conflicts.length) this.error(`blueprint "${name}" conflicts:\n${applied.conflicts.join('\n')}`);
      // CSS keeps its @imports as they are: Vite inlines them only when it
      // recognises them (a query breaks that and the page loses its styles).
      return { code: file.endsWith('.css') ? applied.code : carryBlueprint(applied.code, name), map: null };
    },
    configureServer(server: ViteDevServer) {
      // The Studio's buttons: POST /__blueprints/<check|apply|revert>/<name>.
      // Vite 5 answers any website (CORS *), so a token in the page would
      // leak; a browser always sends Origin on a POST and a page cannot
      // forge it, so only the dev server's own pages get through (DNS
      // rebinding included: its Origin is the attacker's name).
      server.middlewares.use('/__blueprints', (req, res) => {
        const [, action, name] = (req.url ?? '').split('?')[0].split('/');
        const send = (status: number, body: Outcome) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
        if (req.method !== 'POST' || !DEV_ORIGINS.includes(String(req.headers.origin))) return send(403, { ok: false, message: 'only the dev server\'s own pages' });
        const run = { check: checkBlueprint, apply: applyBlueprint, revert: revertBlueprint }[action as 'check'];
        if (!run || !name) return send(404, { ok: false, message: 'POST /__blueprints/<check|apply|revert>/<name>' });
        try {
          const outcome = run(decodeURIComponent(name));
          send(outcome.ok ? 200 : 409, outcome);
        } catch (err) {
          send(400, { ok: false, message: String((err as Error).message) });
        }
      });
      server.watcher.add(BLUEPRINTS);
      // A changed blueprint drops what was served with it; pages reload.
      server.watcher.on('change', path => {
        if (!path.startsWith(BLUEPRINTS) || !path.endsWith('.json')) return;
        const name = path.slice(BLUEPRINTS.length + 1, -'.json'.length);
        for (const mod of server.moduleGraph.idToModuleMap.values()) {
          if (nameOf(mod.id ?? '') === name) server.moduleGraph.invalidateModule(mod);
        }
        server.ws.send({ type: 'full-reload' });
      });
    },
  };
}

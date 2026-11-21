// Blueprints: a view's variant kept as edits, never as a copy. A blueprint
// (`ui/blueprints/<name>.json`) is a list of exact text replacements on
// files under ui/ — the same shape as an agent's Edit. Opening a page with
// `?bp=<name>` serves those files with the edits applied in memory (every
// import below it carries the query, so the whole page sees the variant
// and the app outside stays untouched). "I like it" applies the same edits
// to the real files: what was seen is exactly what lands. An edit whose
// `old` text is gone or no longer unique is a conflict, never a guess.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, relative, resolve, sep } from 'node:path';
import { transformWithEsbuild, type Plugin, type ViteDevServer } from 'vite';
import { applyEdits, type Edit } from '../app/ui/src/shared/edits.ts';

export { applyEdits, type Edit };
export interface Blueprint { title?: string; about?: string; page?: string; edits: Edit[] }

const ROOT = resolve(import.meta.dirname, '../app');
export const BLUEPRINTS = resolve(ROOT, 'ui', 'blueprints');
const NAME = /^[a-z0-9][a-z0-9-]*$/;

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

/** Written by the UI Studio's Code tool: only files under ui/, only text. */
export function saveBlueprint(name: string, bp: Blueprint): Outcome {
  if (!NAME.test(name)) return { ok: false, message: `bad blueprint name "${name}"` };
  const edits = Array.isArray(bp?.edits) ? bp.edits : null;
  if (!edits || !edits.every(e => typeof e?.file === 'string' && inUi(e.file) && typeof e.old === 'string' && typeof e.new === 'string')) {
    return { ok: false, message: 'edits: [{ file under ui/, old, new }]' };
  }
  const clean: Blueprint = { title: String(bp.title ?? name).slice(0, 200), about: String(bp.about ?? '').slice(0, 2000), page: String(bp.page ?? '/').slice(0, 200), edits: edits.map(e => ({ file: e.file, old: e.old, new: e.new })) };
  // Validate before replacing a previously valid blueprint.
  const conflicts: string[] = [];
  for (const file of new Set(clean.edits.map(e => e.file))) {
    try { conflicts.push(...applyEdits(readFileSync(resolve(ROOT, file), 'utf8'), file, clean.edits).conflicts); }
    catch (err) { conflicts.push(`${file}: ${String((err as Error).message)}`); }
  }
  if (conflicts.length) return { ok: false, message: `blueprint "${name}" does not apply:\n  ${conflicts.join('\n  ')}` };
  mkdirSync(BLUEPRINTS, { recursive: true });
  writeFileSync(resolve(BLUEPRINTS, `${name}.json`), `${JSON.stringify(clean, null, 2)}\n`);
  return { ok: true, message: `blueprint "${name}": ${clean.edits.length} validated edits saved` };
}

export function discardBlueprint(name: string): Outcome {
  if (!NAME.test(name)) return { ok: false, message: `bad blueprint name "${name}"` };
  const path = resolve(BLUEPRINTS, `${name}.json`);
  if (existsSync(path)) unlinkSync(path);
  return { ok: true, message: `discarded "${name}"` };
}

export const inUi = (file: string) => file.startsWith('ui/') && !file.split('/').includes('..') && !file.includes('\\') && !/[?#]/.test(file);
const TEXT = new Set(['.tsx', '.ts', '.css', '.json', '.md', '.html', '.svg']);

/** Every text file of ui/ the Code tool can open. */
export function listFiles(): { path: string; size: number }[] {
  const out: { path: string; size: number }[] = [];
  const walk = (dir: string) => {
    if (dir === 'ui/blueprints') return;
    for (const name of readdirSync(resolve(ROOT, dir))) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const rel = `${dir}/${name}`;
      const st = statSync(resolve(ROOT, rel));
      if (st.isDirectory()) { walk(rel); }
      else if (TEXT.has(extname(name))) out.push({ path: rel, size: st.size });
    }
  };
  walk('ui');
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Does this text parse as its kind of file? esbuild for code and CSS. */
export async function checkSource(file: string, text: string): Promise<{ ok: boolean; message?: string; line?: number; column?: number }> {
  const ext = extname(file);
  if (ext === '.json') {
    try { JSON.parse(text); return { ok: true }; } catch (err) {
      const at = Number(/position (\d+)/.exec(String((err as Error).message))?.[1] ?? NaN);
      const line = Number.isFinite(at) ? text.slice(0, at).split('\n').length : undefined;
      return { ok: false, message: String((err as Error).message), line };
    }
  }
  const loader = ({ '.tsx': 'tsx', '.ts': 'ts', '.css': 'css' } as const)[ext as '.ts'];
  if (!loader) return { ok: true };
  try {
    await transformWithEsbuild(text, file, { loader, jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent' });
    return { ok: true };
  } catch (err) {
    const first = (err as { errors?: { text: string; location?: { line: number; column: number } }[] }).errors?.[0];
    return { ok: false, message: first?.text ?? String((err as Error).message), line: first?.location?.line, column: first?.location ? first.location.column + 1 : undefined };
  }
}

const DEV_ORIGINS = ['http://localhost:1420', 'http://127.0.0.1:1420'];

export const body = (req: IncomingMessage): Promise<any> => new Promise((ok, fail) => {
  const parts: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > 8 * 1024 * 1024) { fail(new Error('body too big')); req.destroy(); } else parts.push(c); });
  req.on('end', () => { try { ok(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch (err) { fail(err); } });
  req.on('error', fail);
});
export const reply = (res: ServerResponse, status: number, value: unknown) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
export const ownPage = (req: IncomingMessage) => req.method === 'POST' && DEV_ORIGINS.includes(String(req.headers.origin));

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
      if (file.endsWith('.css')) return { code: applied.code, map: null };
      // Only the pages that show this blueprint reload when it changes; the
      // Studio page writing it keeps its state.
      const reload = file === 'ui/src/main.tsx'
        ? `\nif (import.meta.hot) import.meta.hot.on('vesper:blueprint', d => { if (d.name === ${JSON.stringify(name)}) location.reload(); });\n`
        : '';
      return { code: carryBlueprint(applied.code, name) + reload, map: null };
    },
    configureServer(server: ViteDevServer) {
      // The Studio's buttons: POST /__blueprints/<check|apply|revert>/<name>.
      // Vite 5 answers any website (CORS *), so a token in the page would
      // leak; a browser always sends Origin on a POST and a page cannot
      // forge it, so only the dev server's own pages get through (DNS
      // rebinding included: its Origin is the attacker's name).
      server.middlewares.use('/__blueprints', async (req, res) => {
        const [, action, raw] = (req.url ?? '').split('?')[0].split('/');
        if (!ownPage(req)) return reply(res, 403, { ok: false, message: 'only the dev server\'s own pages' });
        const name = decodeURIComponent(raw ?? '');
        try {
          if (action === 'list') {
            const read = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []).filter(f => f.endsWith('.json') && !f.endsWith('.revert.json'))
              .map(f => { const bp = JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as Blueprint; return { name: f.slice(0, -5), title: bp.title, about: bp.about, page: bp.page ?? '/', files: [...new Set(bp.edits.map(e => e.file))], edits: bp.edits.length }; });
            return reply(res, 200, { drafts: read(BLUEPRINTS), applied: read(APPLIED) });
          }
          if (action === 'get') return reply(res, 200, readBlueprint(name));
          if (action === 'save') { const outcome = saveBlueprint(name, await body(req)); return reply(res, outcome.ok ? 200 : 409, outcome); }
          const run = { check: checkBlueprint, apply: applyBlueprint, revert: revertBlueprint, discard: discardBlueprint }[action as 'check'];
          if (!run || !name) return reply(res, 404, { ok: false, message: 'POST /__blueprints/<list|get|save|check|apply|revert|discard>/<name>' });
          const outcome = run(name);
          reply(res, outcome.ok ? 200 : 409, outcome);
        } catch (err) {
          reply(res, 400, { ok: false, message: String((err as Error).message) });
        }
      });
      // The Code tool: list, read and check the files of ui/ (it never
      // writes them: its changes are a blueprint's edits).
      server.middlewares.use('/__code', async (req, res) => {
        const action = (req.url ?? '').split('?')[0].split('/')[1];
        if (!ownPage(req)) return reply(res, 403, { ok: false, message: 'only the dev server\'s own pages' });
        try {
          if (action === 'files') return reply(res, 200, { root: ROOT, files: listFiles() });
          if (action === 'open') {
            const { targets } = await body(req);
            const list = (Array.isArray(targets) ? targets : []).slice(0, 12) as { file: string; line?: number; col?: number }[];
            if (!list.length || !list.every(t => typeof t.file === 'string' && (inUi(t.file) || t.file.startsWith('crate/src/')) && !t.file.includes('..'))) {
              return reply(res, 400, { ok: false, message: 'files under ui/ or crate/src/' });
            }
            const args = ['--reuse-window', '--goto', ...list.map(t => `${resolve(ROOT, t.file)}:${Number(t.line) || 1}:${Number(t.col) || 1}`)];
            const child = spawn('code', args, { detached: true, stdio: 'ignore' });
            child.on('error', () => undefined);
            child.unref();
            return reply(res, 200, { ok: true });
          }
          const { file, text } = await body(req);
          if (typeof file !== 'string' || !inUi(file)) return reply(res, 400, { ok: false, message: 'a file under ui/' });
          if (action === 'read') return reply(res, 200, { text: readFileSync(resolve(ROOT, file), 'utf8') });
          if (action === 'check' && typeof text === 'string') return reply(res, 200, await checkSource(file, text));
          reply(res, 404, { ok: false, message: 'POST /__code/<files|read|check>' });
        } catch (err) {
          reply(res, 400, { ok: false, message: String((err as Error).message) });
        }
      });
      server.watcher.add(BLUEPRINTS);
      // A changed blueprint drops what was served with it; pages reload.
      const changed = (path: string) => {
        if (!path.startsWith(BLUEPRINTS) || !path.endsWith('.json')) return;
        const name = path.slice(BLUEPRINTS.length + 1, -'.json'.length).split(sep).pop()!;
        for (const mod of server.moduleGraph.idToModuleMap.values()) {
          if (nameOf(mod.id ?? '') === name) server.moduleGraph.invalidateModule(mod);
        }
        server.ws.send({ type: 'custom', event: 'vesper:blueprint', data: { name } });
      };
      server.watcher.on('change', changed);
      server.watcher.on('add', changed);
      server.watcher.on('unlink', changed);
    },
  };
}

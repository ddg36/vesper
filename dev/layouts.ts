// The Constructor's saved designs: `ui/components/demo_constructor/<name>/layout.json` (the design, the Constructor
// opens it again) and a `demo.tsx` that draws it, so the gallery lists it by itself. A `demo.tsx` that is already
// there is never overwritten: someone may have written in it.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import { body, ownPage, reply } from './blueprints.ts';

const ROOT = resolve(import.meta.dirname, '../app');
export const LAYOUTS = resolve(ROOT, 'ui', 'components', 'demo_constructor');
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_BYTES = 512 * 1024;

export interface Outcome { ok: boolean; message: string }

const DEMO = `import { Rendered, type LayoutDoc } from '../Rendered.tsx';
import layout from './layout.json';

export function Demo() {
  return <Rendered doc={layout as LayoutDoc} />;
}
`;

const blockOk = (b: any): boolean =>
  !!b && typeof b.id === 'string' && (b.kind === 'frame' || b.kind === 'block') && typeof b.type === 'string'
  && Number.isFinite(b.x) && Number.isFinite(b.y) && typeof b.props === 'object' && b.props !== null
  && (b.children === undefined || (Array.isArray(b.children) && b.children.every(blockOk)));

export function saveLayout(root: string, name: string, doc: any): Outcome {
  if (!NAME.test(name)) return { ok: false, message: `name "${name}": lowercase letters, digits and dashes only` };
  if (!doc || doc.v !== 1 || !Array.isArray(doc.blocks) || !doc.blocks.every(blockOk)) return { ok: false, message: 'not a design' };
  const json = `${JSON.stringify(doc, null, 2)}\n`;
  if (json.length > MAX_BYTES) return { ok: false, message: 'the design is too big' };
  const dir = resolve(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, 'layout.json'), json);
  if (!existsSync(resolve(dir, 'demo.tsx'))) writeFileSync(resolve(dir, 'demo.tsx'), DEMO);
  return { ok: true, message: `saved ${name}` };
}

export function listLayouts(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory() && NAME.test(d.name) && existsSync(resolve(root, d.name, 'layout.json')))
    .map(d => d.name).sort();
}

export function readLayout(root: string, name: string): unknown {
  if (!NAME.test(name) || !existsSync(resolve(root, name, 'layout.json'))) throw new Error(`design "${name}" not found`);
  return JSON.parse(readFileSync(resolve(root, name, 'layout.json'), 'utf8'));
}

/** POST /__constructor/<list|get|save>/<name>: only the dev server's own pages (the same Origin rule as the blueprints). */
export function layouts(): Plugin {
  return {
    name: 'vesper-layouts',
    configureServer(server: ViteDevServer) {
      server.middlewares.use('/__constructor', async (req, res) => {
        const [, action, raw] = (req.url ?? '').split('?')[0].split('/');
        if (!ownPage(req)) return reply(res, 403, { ok: false, message: 'only the dev server\'s own pages' });
        const name = decodeURIComponent(raw ?? '');
        try {
          if (action === 'list') return reply(res, 200, { names: listLayouts(LAYOUTS) });
          if (action === 'get') return reply(res, 200, readLayout(LAYOUTS, name));
          if (action === 'save') { const outcome = saveLayout(LAYOUTS, name, await body(req)); return reply(res, outcome.ok ? 200 : 400, outcome); }
          reply(res, 404, { ok: false, message: 'POST /__constructor/<list|get|save>/<name>' });
        } catch (err) {
          reply(res, 400, { ok: false, message: String((err as Error).message) });
        }
      });
    },
  };
}

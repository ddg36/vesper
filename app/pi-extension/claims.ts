// Lanes for agents sharing one checkout: each says which paths it is working
// on (`.agent-claims.json` at the repository's root, written with
// `node --experimental-strip-types dev/claims.ts`), and the others leave them
// alone. A claim lapses by itself (its `until`), so a forgotten one never
// blocks for long. Here, inside every vesper Pi: an edit / write to a path
// another agent claimed is stopped, with who and why, before anyone is asked.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

export const FILE = '.agent-claims.json';
export const TTL_MS = 2 * 60 * 60 * 1000;
/** Pi's own name in the claims: its claims never stop it. */
const ME = 'pi';

export interface Claim { agent: string; paths: string[]; note: string; since: number; until: number }

/** The folder holding the claims file nearest above `path`, or null. */
export function rootOf(path: string): string | null {
  for (let dir = dirname(resolve(path)); ; dir = dirname(dir)) {
    if (existsSync(join(dir, FILE))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

export function readClaims(root: string, now = Date.now()): Claim[] {
  try {
    const all = JSON.parse(readFileSync(join(root, FILE), 'utf8'));
    return Array.isArray(all) ? all.filter((c: Claim) => c && typeof c.agent === 'string' && Array.isArray(c.paths) && c.until > now) : [];
  } catch {
    return [];
  }
}

export function writeClaims(root: string, claims: Claim[]) {
  writeFileSync(join(root, FILE), `${JSON.stringify(claims, null, 2)}\n`);
}

/** `ui/x/**` or `ui/x/` = everything under it; `*` = within one folder; else the path itself. */
export function matches(glob: string, rel: string): boolean {
  const g = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  const p = rel.replace(/\\/g, '/');
  if (g.endsWith('/')) return p.startsWith(g);
  const re = new RegExp(`^${g.split('**').map(part => part.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*')}$`);
  return re.test(p);
}

/** Another agent's live claim on `path`, if any. */
export function ownerOf(path: string, agent = ME, now = Date.now()): Claim | null {
  const root = rootOf(path);
  if (!root) return null;
  const rel = relative(root, resolve(path)).split(sep).join('/');
  if (rel.startsWith('..')) return null;
  return readClaims(root, now).find(c => c.agent !== agent && c.paths.some(g => matches(g, rel))) ?? null;
}

export function installClaims(pi: any) {
  pi.on('tool_call', async (event: any, ctx: any) => {
    if (event.toolName !== 'edit' && event.toolName !== 'write') return undefined;
    const path = String(event.input?.path ?? '');
    if (!path) return undefined;
    const owner = ownerOf(resolve(ctx?.cwd ?? '.', path));
    if (!owner) return undefined;
    const minutes = Math.max(1, Math.round((owner.until - Date.now()) / 60000));
    return {
      block: true,
      reason: `${path} is being worked on by another agent (${owner.agent}${owner.note ? `: ${owner.note}` : ''}) for about ${minutes} more minutes. Do not change it now: work elsewhere, or ask the person.`,
    };
  });
}

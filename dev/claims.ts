// Lanes for agents sharing this checkout (pi-extension/claims.ts reads them):
//   node --experimental-strip-types dev/claims.ts claim <agent> <path|glob>... [--note "…"] [--hours 2]
//   node --experimental-strip-types dev/claims.ts release <agent> [path|glob]...
//   node --experimental-strip-types dev/claims.ts list
//   node --experimental-strip-types dev/claims.ts who <path>
// Paths are relative to vesper's root; `dir/**` or `dir/` claims a folder.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FILE, readClaims, writeClaims, ownerOf, TTL_MS, type Claim } from '../app/pi-extension/claims.ts';

const root = join(import.meta.dirname, '..');
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest.splice(i, 2)[1] : undefined; };
const note = flag('note') ?? '';
const hours = Number(flag('hours') ?? TTL_MS / 3_600_000);
const all = existsSync(join(root, FILE)) ? readClaims(root) : [];
const ago = (ms: number) => `${Math.round(ms / 60000)} min`;

if (cmd === 'claim') {
  const [agent, ...paths] = rest;
  if (!agent || !paths.length) throw new Error('claim <agent> <path>...');
  const now = Date.now();
  writeClaims(root, [...all.filter(c => !(c.agent === agent && c.paths.join() === paths.join())), { agent, paths, note, since: now, until: now + hours * 3_600_000 } satisfies Claim]);
  console.log(`${agent} claims ${paths.join(', ')} for ${hours} h`);
} else if (cmd === 'release') {
  const [agent, ...paths] = rest;
  const kept = all.filter(c => c.agent !== agent || (paths.length > 0 && !c.paths.some(p => paths.includes(p))));
  writeClaims(root, kept);
  console.log(`released ${all.length - kept.length} claim(s) of ${agent}`);
} else if (cmd === 'who') {
  const owner = ownerOf(join(root, rest[0] ?? ''), '');
  console.log(owner ? `${owner.agent}${owner.note ? ` (${owner.note})` : ''}, ${ago(owner.until - Date.now())} left` : 'nobody');
} else {
  if (!all.length) console.log('no live claims');
  for (const c of all) console.log(`${c.agent.padEnd(8)} ${c.paths.join(', ')}${c.note ? `  — ${c.note}` : ''}  (${ago(c.until - Date.now())} left)`);
}

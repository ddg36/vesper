// The UI's errors that break it at runtime (not the components' loose prop types): a name that
// does not exist, an import of a missing module or export, an import clashing with a local
// declaration, a duplicate import or a name declared twice (a SyntaxError in the browser). Usage: node dev/check-ui.mjs.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BREAKS = /error TS(2300|2304|2305|2307|2440|2451|2552|1\d{3}):/;
// ponytail: files nothing imports (kept by their owner); drop a line when the file goes.
const UNUSED = [];
let out = '';
try {
  execFileSync(process.execPath, [fileURLToPath(new URL('./node_modules/typescript/bin/tsc', import.meta.url)), '--noEmit', '-p', fileURLToPath(new URL('./tsconfig.json', import.meta.url))], { cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
} catch (e) {
  out = String(e.stdout ?? '');
  if (!out.includes('error TS')) { console.error(String(e.stderr ?? e.message)); process.exit(1); }
}
const broken = out.replaceAll('\\', '/').split('\n').filter(l => /^app\/ui\//.test(l) && BREAKS.test(l))
  .filter(l => !/TS2305: Module '"preact"' has no exported member 'ReactNode'/.test(l))
  .filter(l => !UNUSED.some(f => l.startsWith(f)));
broken.forEach(l => console.log(l));
console.log(broken.length ? `${broken.length} errors that break the UI` : 'ui ok');
process.exit(broken.length ? 1 : 0);

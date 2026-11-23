// Compile the browser-only capture/download views from Vesper Basics.
// Only panel.js and panel.css ship: installed extensions never read the repo.
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const output = resolve(root, 'dev', 'integration-sources', 'aurora', 'extensions', 'aihub', 'browser-tools');
await mkdir(output, { recursive: true });
await build({
  entryPoints: [resolve(root, 'app', 'ui', 'src', 'modules', 'extension', 'view', 'BrowserTools.tsx')],
  outfile: resolve(output, 'panel.js'),
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: ['chrome120'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: true,
  legalComments: 'none',
  plugins: [{ name: 'vesper-ui-path', setup(ctx) {
    ctx.onResolve({ filter: /^\/ui\// }, args => ({ path: resolve(root, 'app', 'ui', args.path.slice(4)) }));
  } }],
  loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file', '.svg': 'dataurl', '.png': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
});
const js = await readFile(resolve(output, 'panel.js'), 'utf8');
const css = await readFile(resolve(output, 'panel.css'), 'utf8');
if (!js.includes('capture-popup.js') || !js.includes('downloads.js') || !css.includes('vesper-browser-tools')) {
  throw new Error('Browser Tools bundle did not include its controllers and Vesper styling');
}
console.log('Vesper browser tools bundled: self-contained capture and downloads views');

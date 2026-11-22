// Build the canonical Vesper Preact Scratchpad for Aurora's own extension origin.
// Never copy editor logic into the extension: it receives compiled assets only.
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const output = process.argv.includes('--vendored')
  ? resolve(root, 'dev', 'integration-sources', 'aurora', 'extensions', 'aihub', 'scratchpad-embed')
  : resolve(root, '..', 'aurora', 'extensions', 'aihub', 'scratchpad-embed');
await build({
  entryPoints: [resolve(root, 'app', 'ui', 'src', 'modules', 'scratchpad', 'view', 'ExtensionPanel.tsx')],
  outfile: resolve(output, 'panel.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome120'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: true,
  legalComments: 'none',
  plugins: [{ name: 'vesper-ui-path', setup(build) {
    build.onResolve({ filter: /^\/ui\// }, args => ({ path: resolve(root, 'app', 'ui', args.path.slice(4)) }));
  } }],
  loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file', '.svg': 'dataurl', '.png': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
});
console.log('Vesper Scratchpad bundle generated in Aurora extension');

// Pegá el texto que emitió ChatGPT en un archivo y corré:
//   node extensions/aihub/tests/probar-varias-tools.mjs turno.txt
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const ctx = { globalThis: null, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync('extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8'), ctx);
const { validar } = ctx.__vigiliaValidar;

const texto = readFileSync(process.argv[2] || '/dev/stdin', 'utf8');
const r = validar(texto);
console.log(JSON.stringify({
  ok: r.ok, tool: r.tool, repairKind: r.repairKind, code: r.code,
  tools: r.tools?.map(t => t.tool), rejected: r.rejected, error: r.error,
}, null, 2));

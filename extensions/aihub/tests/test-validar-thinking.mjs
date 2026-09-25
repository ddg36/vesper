// Check: thinking drafts must not count as requests (casos reales de DeepSeek).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { globalThis: null, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/validar.js',
  'utf8'), ctx);
const { validar } = ctx.__vigiliaValidar;

// Caso real turno 4: 3 borradores en thinking + 1 pedido real.
const turno4 = `[thinking]
Podria usar {"tool":"edit"...} pero mejor reviso.
Quiza {"tool":"edit","args":{"path":"...","edits":[...]}}
Voy a emitir {"tool":"grep","args":{"pattern":"GetAvailableTankReinforcements","path":"/x.sp"}}
[/thinking]

\`\`\`json
{"tool":"grep","args":{"pattern":"GetAvailableTankReinforcements","path":"/x.sp"}}
\`\`\``;
let r = validar(turno4);
assert.equal(r.ok, true, `esperaba ok, dio: ${r.error}`);
assert.equal(r.tool, 'grep');
assert.equal(r.args.pattern, 'GetAvailableTankReinforcements');

// Caso real turno 0: 11 borradores + 1 real.
const turno0 = '[thinking]\n'
  + '{"tool":"vesper_help","args":{"tool":"edit"}}\n'.repeat(11)
  + '[/thinking]\n```json\n'
  + '{"tool":"vesper_help","args":{"tool":"edit"}}\n```';
r = validar(turno0);
assert.equal(r.ok, true, `esperaba ok, dio: ${r.error}`);
assert.equal(r.tool, 'vesper_help');

// Un borrador con placeholders SOLO en thinking no debe ejecutarse.
r = validar(`[thinking]{"tool":"edit","args":{"path":"...","old_string":"..."}}[/thinking]\n\nListo, no hago nada.`);
assert.equal(r.ok, false);
assert.equal(r.error, null, 'debe ser "sin tool", no un error');

// Thinking sin cerrar (stream a medias) tampoco cuenta.
r = validar(`[thinking]\nvoy a usar {"tool":"bash","args":{"command":"ls"}}`);
assert.equal(r.ok, false);
assert.equal(r.error, null);

// JSON desnudo, aunque contenga una o varias llamadas, no es una fuente
// ejecutable. Sólo el bloque json etiquetado puede activar una tool.
r = validar(`{"tool":"read","args":{"path":"/a"}}\n{"tool":"read","args":{"path":"/b"}}`);
assert.equal(r.ok, false);
assert.equal(r.error, null);

// Batch legitimo con thinking arriba sigue funcionando.
r = validar('[thinking]pienso {"tool":"read","args":{}}[/thinking]\n'
  + '```json\n{"mode":"parallel","tools":[{"id":"a","tool":"read","args":{"path":"/a"}},{"id":"b","tool":"read","args":{"path":"/b"}}]}\n```');
assert.equal(r.ok, true, `esperaba batch ok, dio: ${r.error}`);
assert.equal(r.tool, 'multi_tool');
assert.equal(r.tools.length, 2);

console.log('THINKING_FIX_OK');

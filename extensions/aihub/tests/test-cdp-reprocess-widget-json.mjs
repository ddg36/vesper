import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const providerContext = vm.createContext({
  globalThis: null, window: null,
  location: { hostname: 'gemini.google.com', href: 'https://gemini.google.com/app/test', pathname: '/app/test' },
  JSON, Object, Array, String, Number, Boolean, RegExp, Error, SyntaxError,
  Map, Set, WeakMap, WeakSet, Date, Math, Promise, Uint8Array, TextEncoder,
  File: class File {}, DataTransfer: class DataTransfer {},
  ClipboardEvent: class ClipboardEvent {}, KeyboardEvent: class KeyboardEvent {},
  Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
});
providerContext.globalThis = providerContext;
providerContext.window = providerContext;
vm.runInContext(fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8',
), providerContext, { filename: 'validar.js' });
vm.runInContext(fs.readFileSync(
  'extensions/aihub/content-scripts/relay/relay-utils.js', 'utf8',
), providerContext, { filename: 'relay-utils.js' });

let turns = [];
const codeNode = text => ({ textContent: text, innerText: text });
const turn = (id, text, code = '') => ({
  id, innerText: text, textContent: text,
  querySelectorAll(selector) {
    if ((selector === 'code-block code, pre code, pre' || selector === 'pre code, pre') && code) return [codeNode(code)];
    if (selector === '.view-lines' && this.monaco) return [codeNode(this.monaco)];
    return [];
  },
});
const provider = {
  id: 'gemini',
  codeBlock: { readers: [{ kind: 'selector', selector: 'code-block code, pre code, pre' }] },
  observe: { readAssistant: node => node.innerText },
};
const driver = {
  turnosDelModelo: () => [...turns],
  leerTurno: node => node.innerText,
  idTurno: node => node.id,
};
providerContext.__vesperRelayV2.findProvider = () => provider;
providerContext.__vigiliaContrato = { driverDe: () => driver };

const chrome = {
  debugger: {
    onDetach: { addListener() {} },
    async attach() {},
    async detach() {},
    async getTargets() { return []; },
    async sendCommand(_source, method, params = {}) {
      if (method === 'Runtime.evaluate') {
        let value = vm.runInContext(params.expression, providerContext);
        if (params.awaitPromise) value = await value;
        return { result: { value } };
      }
      return {};
    },
  },
};
const worker = vm.createContext({
  globalThis: null, chrome, URL, JSON, Object, Array, String, Number, Boolean,
  RegExp, Error, DOMException, Map, Set, Promise, Date, Math, setTimeout, clearTimeout,
});
worker.globalThis = worker;
vm.runInContext(fs.readFileSync(
  'extensions/aihub/background/cdp-deliver.js', 'utf8',
), worker, { filename: 'cdp-deliver.js' });

const replay = () => worker.VesperCdpDeliver.deliver({
  urlFragment: 'gemini.google.com', op: 'search_tool_last', tabId: 7,
});
const fence = raw => `\`\`\`json\n${raw}\n\`\`\``;

// Una tool truncada en el widget más reciente debe bloquear una válida vieja.
turns = [
  turn('old', fence('{"tool":"read","args":{"path":"old.txt"}}')),
  turn('broken', 'Voy a ejecutar la operación.', 'JSON{"tool":"write","args":{"path":"new.txt","content":"sin cierre}'),
];
let result = await replay();
assert.equal(result.ok, false);
assert.equal(result.blockedByLatestTurn, true);
assert.equal(result.turnId, 'broken');
assert.match(String(result.error || ''), /incomplete|unterminated|truncated|close/i);
assert.match(result.code, /"tool":"write"/,
  'el reproceso debe conservar el widget roto para construir feedback específico');

// DeepSeek puede cerrar args pero olvidar cerrar cada hijo antes del siguiente.
// Es una reparación determinista: no se modifica ningún comando del batch.
const deepseekBatch = '{"mode":"parallel","tools":['
  + '{"id":"a","tool":"bash","args":{"command":"echo a"},'
  + '{"id":"b","tool":"bash","args":{"command":"echo b"},'
  + '{"id":"c","tool":"bash","args":{"command":"echo c"},'
  + '{"id":"d","tool":"bash","args":{"command":"echo d"}}]}';
turns = [turn('deepseek-batch', 'Operaciones:', deepseekBatch)];
result = await replay();
assert.equal(result.ok, true, result.error);
assert.equal(result.hallazgo.batch, true);
assert.equal(result.hallazgo.reparado, '}}}');
assert.equal(result.hallazgo.tools.map(item => item.args.command).join('|'), 'echo a|echo b|echo c|echo d');

// No prefiltrar sólo {tool,args}: el validador admite batch y alias arguments.
turns = [turn('batch', 'Operaciones:', JSON.stringify({
  mode: 'parallel',
  tools: [
    { id: 'one', tool: 'read', args: { path: 'a.txt' } },
    { id: 'two', tool: 'read', args: { path: 'b.txt' } },
  ],
}))];
result = await replay();
assert.equal(result.ok, true, result.error);
assert.equal(result.hallazgo.mode, 'parallel');
assert.equal(result.hallazgo.tools.length, 2);

turns = [turn('alias', 'Operación:', '{"tool":"read","arguments":{"path":"alias.txt"}}')];
result = await replay();
assert.equal(result.ok, true, result.error);
assert.equal(result.hallazgo.tool, 'read');
assert.equal(result.hallazgo.args.path, 'alias.txt');

// Qwen sólo declara el tipo de bloque. El deliver no conoce .view-lines ni
// llama métodos propios del provider: relay-utils resuelve Monaco por contrato.
provider.id = 'qwen';
provider.codeBlock = { readers: [
  { kind: 'monaco' },
  { kind: 'codemirror' },
  { kind: 'selector', selector: 'pre code, pre' },
] };
const qwenTurn = turn('qwen-monaco', 'Thinking completed JSON 1 {"tool":"bash","args":{"command":"pwd"}}');
qwenTurn.monaco = '{"tool":"bash","args":{"command":"pwd"}}';
turns = [qwenTurn];
result = await replay();
assert.equal(result.ok, true, result.error);
assert.equal(result.provider, 'qwen');
assert.equal(result.hallazgo.tool, 'bash');
assert.equal(result.hallazgo.args.command, 'pwd');

const qwenPreTurn = turn(
  'qwen-pre',
  'Thinking completed. Voy a leer el archivo.',
  '{"tool":"read","args":{"path":"new-renderer.txt"}}',
);
turns = [qwenPreTurn];
result = await replay();
assert.equal(result.ok, true, result.error);
assert.equal(result.provider, 'qwen');
assert.equal(result.hallazgo.tool, 'read');
assert.equal(result.hallazgo.args.path, 'new-renderer.txt');
assert.match(result.text, /```json[\s\S]*new-renderer\.txt/,
  'CDP debe reconstruir el PRE nuevo de Qwen como bloque JSON explícito');

// DeepSeek envuelve un bloque de tool válido en prosa "yo no lo ejecuto (no
// puedo), pero tú sí — cópialo y pégalo en Vesper". Es una ENTREGA real, no un
// ejemplo muerto: la contraseñal copiar/pegar/pruébalo anula tool_json_quoted y
// tanto la detección automática como Reprocesar lo ejecutan.
provider.id = 'deepseek';
provider.codeBlock = { readers: [{ kind: 'selector', selector: 'pre code, pre' }] };
turns = [turn('ds-deliver',
  'Entendido. Ahora toca probar la tool bash.\n\n'
  + 'Te preparo el bloque exacto que debes copiar y pegar en tu chat con Vesper. '
  + 'Yo **no lo ejecuto** (no puedo), pero tú sí.\n\n'
  + fence('{"tool":"vesper_help","args":{}}')
  + '\n\n**Pruébalo** y dime qué sigue. ¡Adelante, copia y pega!')];
result = await replay();
assert.equal(result.ok, true, result.error);
assert.equal(result.hallazgo.tool, 'vesper_help');

// Ejemplo genuinamente muerto ("no sería ejecutada por ningún sistema"): la
// detección automática lo ignora, pero un clic manual de Reprocesar es una
// orden explícita — search_tool_last revalida el bloque aislado.
turns = [turn('ds-dead',
  'No tengo el namespace Vesper expuesto como herramienta invocable, así que '
  + 'no puedo emitir una llamada real tipo:\n\n'
  + fence('{"tool":"vesper_help","args":{}}')
  + '\n\nporque no sería ejecutada por ningún sistema conectado desde mi lado.')];
result = await replay();
assert.equal(result.ok, true, result.error);
assert.equal(result.hallazgo.tool, 'vesper_help');
assert.equal(result.hallazgo.quotedOverride, true);

console.log('CDP_REPROCESS_WIDGET_JSON_OK');

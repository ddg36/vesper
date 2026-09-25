import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ globalThis: null, JSON, Object, Array, String, Number, Boolean, Error, SyntaxError, RegExp, Set });
ctx.globalThis = ctx;
vm.runInContext(fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/limites.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8'), ctx);
const { validar } = ctx.__vigiliaValidar;

const code = `function hello(name) {
  return "Hola " + name;
}`;

let result = validar(`\`\`\`xml
<tool_call name="write"><arguments>
  <arg name="path">src/hello.js</arg>
  <arg name="content"><![CDATA[${code}]]></arg>
</arguments></tool_call>
\`\`\``);
assert.equal(result.ok, true, result.error);
assert.equal(result.tool, 'write');
assert.equal(result.args.path, 'src/hello.js');
assert.equal(result.args.content, code);
assert.equal(result.toolFormat, 'xml');

result = validar('<tool_call name="read"><arguments><arg name="path">README.md</arg></arguments></tool_call>');
assert.equal(result.ok, true);
assert.equal(result.tool, 'read');

result = validar('Ejemplo citado: <tool_call name="write"><arguments><arg name="path">x</arg></arguments></tool_call>');
assert.equal(result.ok, false, 'XML rodeado por prosa nunca debe ejecutarse');

result = validar('[thinking]<tool_call name="bash"><arguments><arg name="command">oops</arg></arguments></tool_call>[/thinking]');
assert.equal(result.ok, false, 'XML en thinking nunca debe ejecutarse');

result = validar('<!DOCTYPE x><tool_call name="read"><arguments></arguments></tool_call>');
assert.equal(result.ok, false);

result = validar([
  '<tool_call name="read"><arguments><arg name="path">a</arg></arguments></tool_call>',
  '<tool_call name="grep"><arguments><arg name="pattern">x</arg><arg name="path">.</arg></arguments></tool_call>',
].join('\n'));
assert.equal(result.ok, true);
assert.equal(result.tool, 'multi_tool');
assert.equal(result.mode, 'parallel');
assert.equal(result.tools.length, 2);

console.log('VIGILIA_XML_PARSER_OK');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// --- BUG A raíz: el lector de bloques de código no debe colapsar whitespace ---
const relayUtils = fs.readFileSync('extensions/aihub/content-scripts/relay/relay-utils.js', 'utf8');
assert.doesNotMatch(
  relayUtils,
  /tag === 'pre'[\s\S]{0,240}\binnerText\b/,
  'la rama <pre> de domToMarkdown no debe usar innerText (colapsa los \\n del código)',
);
assert.match(relayUtils, /function readCodeText\(target\)/, 'debe existir readCodeText');
assert.match(relayUtils, /readCodeText\(target\)\.replace\(\/\\n\+\$\//, 'la rama <pre> debe leer con readCodeText');

// readCodeText: <br> -> \n, resto textContent literal, sin colapsar espacios.
const slice = relayUtils.match(/function readCodeText\(target\) \{[\s\S]*?\n  \}/)[0];
const ctx = { Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 } };
vm.createContext(ctx);
vm.runInContext(`${slice}; globalThis.readCodeText = readCodeText;`, ctx);
const textNode = t => ({ nodeType: 3, textContent: t });
const brNode = { nodeType: 1, tagName: 'BR', childNodes: [] };
const preNoBr = { querySelector: () => null, textContent: "line1\nline2\n  indented" };
assert.equal(ctx.readCodeText(preNoBr), "line1\nline2\n  indented", 'textContent literal cuando no hay <br>');
const preWithBr = {
  querySelector: sel => (sel === 'br' ? brNode : null),
  childNodes: [textNode('a'), brNode, textNode('b')],
};
assert.equal(ctx.readCodeText(preWithBr), 'a\nb', '<br> se mapea a \\n');

// --- BUG A defensa: heredoc roto rechazado antes de ejecutar bash ---
const host = fs.readFileSync('src/pi_tools/pi-tool-host.mjs', 'utf8');
assert.match(host, /function brokenHeredoc\(command\)/, 'debe existir brokenHeredoc');
assert.match(host, /const word = brokenHeredoc\(normalized\.command\);/, 'normalizeBashArgs debe llamar brokenHeredoc');

const hSlice = host.match(/const HEREDOC_RE =[\s\S]*?function brokenHeredoc\(command\) \{[\s\S]*?\n\}/)[0];
const hctx = {};
vm.createContext(hctx);
vm.runInContext(`${hSlice}; globalThis.brokenHeredoc = brokenHeredoc;`, hctx);
const B = hctx.brokenHeredoc;
assert.equal(B("cd X && python - <<'PY' import asyncio sys PY\"}}"), 'PY', 'heredoc aplastado a una línea -> roto');
assert.equal(B('python - <<PY\nimport x\nPY'), null, 'heredoc bien formado -> ok');
assert.equal(B('cat <<-EOF\n\thi\n\tEOF'), null, '<<- con tabs -> ok');
assert.equal(B("grep '<<foo' file.txt"), null, '<< dentro de comilla, no es redirección -> ok');
assert.equal(B('echo hi'), null, 'sin heredoc -> ok');
assert.equal(B("python <<<'print(1)'"), null, 'here-string <<< -> ok');
assert.equal(B('a=$((1 << 2))'), null, 'shift aritmético -> ok');

console.log('TOOL_NEWLINE_AND_HEREDOC_OK');

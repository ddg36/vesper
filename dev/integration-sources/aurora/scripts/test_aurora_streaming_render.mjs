import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createMarkdownStream, renderMarkdownLight } from '../ui/modules/ai-chat/scripts/chat/renderizar.js';

const cases = [
  'Hola mundo\n\nOtro párrafo con **negrita**.\n\nTercero con [enlace](https://example.com).\n\n',
  '# Título\n\n## Subtítulo\n\nTexto normal\ncon salto.\n\nFinal',
  'Primer párrafo\n\n```javascript\nconst code = 1;\nconsole.log(code);\n```\n\nTexto final',
  '```python\nprint("uno")\nprint("dos")\n```\n\nDespués\n\nOtro',
  '- una\n\n- dos\n\nTexto de cierre\n\n# Cabeza',
  'Intro\n\n| A | B |\n| --- | --- |\n| hola | adiós |\n\nFinal',
  'Intro\n\n1. primera\n\nsegunda línea\n\n2. segunda\n\n# Final',
  'Intro\n\n```json\n{\n  "big": "unclosed\\nlong"\n}\n```\n\nOutro',
  'Texto con `backticks` y enlace [x](javascript:alert(1)).\n\nSiguiente',
];
for (const source of cases) {
  for (const chunk of [1, 3, 17, 128]) {
    const stream = createMarkdownStream();
    let committed = '';
    let current = '';
    for (let i = 0; i < source.length; i += chunk) {
      current += source.slice(i, i + chunk);
      const step = stream.update(current);
      committed += step.committed.join('');
      assert.equal(committed + step.tail, renderMarkdownLight(current),
        `Streaming result differs at offset ${i} size ${chunk}: ${JSON.stringify(source)}`);
    }
    const replaced = 'Reinicio después de editar\n\ntexto nuevo';
    const reset = stream.update(replaced);
    assert.equal(reset.reset, true);
    assert.equal(reset.committed.join('') + reset.tail, renderMarkdownLight(replaced));
  }
}
const body = Array.from({length: 240}, (_, i) =>
  `## Bloque ${i}\n\n` + 'Lorem ipsum dolor sit amet, '.repeat(12) + '\n\n').join('');
const pieces = [];
for (let i = 0; i < body.length; i += 256) pieces.push(body.slice(i, i + 256));
let current = '';
let start = performance.now();
for (const piece of pieces) { current += piece; renderMarkdownLight(current); }
const fullMs = performance.now() - start;
current = '';
const stream = createMarkdownStream();
let accumulated = '';
let maxTail = 0;
start = performance.now();
for (const piece of pieces) {
  current += piece;
  const result = stream.update(current);
  accumulated += result.committed.join('');
  maxTail = Math.max(maxTail, result.tail.length);
}
const step = stream.update(current);
const incrementalMs = performance.now() - start;
assert.equal(accumulated + step.tail, renderMarkdownLight(body));
console.log('STREAM_MARKDOWN_EQUIVALENCE_OK', cases.length * 4, 'partial/update cases', 'full_ms', fullMs.toFixed(1), 'incremental_ms', incrementalMs.toFixed(1), 'speedup', (fullMs / incrementalMs).toFixed(1), 'max_tail_chars', maxTail);

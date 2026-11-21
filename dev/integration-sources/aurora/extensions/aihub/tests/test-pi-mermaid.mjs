import assert from 'node:assert/strict';
import { renderPiMermaid } from '../../../ui/components/ai-chat/PiMermaid.js';

const svg = renderPiMermaid('flowchart LR\nA[Inicio] -->|continúa| B{¿Listo?}\nB -.-> C(Fin)');
assert.match(svg, /<svg/);
assert.match(svg, /Inicio/);
assert.match(svg, /¿Listo\?/);
assert.match(svg, /continúa/);
assert.match(svg, /stroke-dasharray/);
assert.equal(renderPiMermaid('sequenceDiagram\nAlice->>Bob: hola'), '');
assert.equal(renderPiMermaid('flowchart TD\nA'), '');

console.log('pi mermaid renderer: ok');

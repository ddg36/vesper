import assert from 'node:assert/strict';
import { jsEventSummaries } from './analyze.ts';

const dom = ['const button = document.querySelector("#send");', 'button.addEventListener("click", sendMessage);', 'function sendMessage() { render(); }'].join('\n');
const js = jsEventSummaries(dom, 'src/app.js');
assert.equal(js.length, 1);
assert.equal(js[0].file, 'src/app.js');
assert.equal(js[0].line, 2);
assert.equal(js[0].target, '#send');
assert.equal(js[0].handler, 'sendMessage');
assert.ok(js[0].steps.includes('render()'));

const tsx = ['function Example() {', '  return <button id="submit" onClick={handleSubmit}>Send</button>;', '}'].join('\n');
const jsx = jsEventSummaries(tsx, 'ui/Example.tsx');
assert.equal(jsx.length, 1);
assert.equal(jsx[0].target, '#submit');
assert.equal(jsx[0].line, 2);
assert.equal(jsx[0].handler, 'handleSubmit');
assert.equal(jsEventSummaries('const answer = 42;', 'file.js').length, 0);

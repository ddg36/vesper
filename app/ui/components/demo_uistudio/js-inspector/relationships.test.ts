import assert from 'node:assert/strict';
import { resolveJsRelationships } from './relationships.ts';
import { jsEventSummaries } from './analyze.ts';

const app = [
  "import { submit as sendMessage } from './handlers';",
  "const button = document.querySelector('#send');",
  "button.addEventListener('click', sendMessage);",
].join('\n');
const handler = 'export function submit() { validate(); render(); }';
const files: Record<string, string> = { 'src/handlers.ts': handler, 'src/events/handlers.ts': handler };
const read = async (file: string) => {
  if (!(file in files)) throw new Error('Missing ' + file);
  return files[file];
};
const [resolved] = await resolveJsRelationships(jsEventSummaries(app, 'src/app.ts'), app, 'src/app.ts', read);
assert.equal(resolved.handlerFile, 'src/handlers.ts');
assert.equal(resolved.handlerLine, 1);
assert.deepEqual(resolved.steps, ['validate()', 'render()']);
assert.match(resolved.handlerSnippet ?? '', /export function submit/);

const localSource = "const b = document.querySelector('#b'); b.addEventListener('click', local);\nfunction local() { repaint(); }";
const [local] = await resolveJsRelationships(jsEventSummaries(localSource, 'src/main.js'), localSource, 'src/main.js');
assert.equal(local.handlerFile, 'src/main.js');
assert.equal(local.handlerLine, 2);
assert.deepEqual(local.steps, ['repaint()']);

const unknown = "const b = document.querySelector('#b'); b.addEventListener('click', missing);";
const [unresolved] = await resolveJsRelationships(jsEventSummaries(unknown, 'src/app.js'), unknown, 'src/app.js', read);
assert.equal(unresolved.handlerFile, undefined);
assert.equal(unresolved.handlerLine, undefined);

const nested = "import { submit } from '../events/handlers';\nconst b = document.querySelector('#b'); b.addEventListener('click', submit);";
const [up] = await resolveJsRelationships(jsEventSummaries(nested, 'src/components/panel.tsx'), nested, 'src/components/panel.tsx', read);
assert.equal(up.handlerFile, 'src/events/handlers.ts');

const bounded = [
  "const button = document.querySelector('#b');",
  "button.addEventListener('click', later);",
  "const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };",
  "const observer = new ResizeObserver(later); observer.observe(button);",
].join('\n');
const [boundedEvent] = await resolveJsRelationships(jsEventSummaries(bounded, 'src/bounded.js'), bounded, 'src/bounded.js');
assert.deepEqual(boundedEvent.steps, ['cancelAnimationFrame()', 'requestAnimationFrame()'],
  'functions following the handler must not enter its call tree');
assert.ok(!boundedEvent.handlerSnippet?.includes('ResizeObserver'), 'snippet stops at the handler close brace');

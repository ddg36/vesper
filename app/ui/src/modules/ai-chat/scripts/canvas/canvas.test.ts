// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/canvas/canvas.test.ts
import assert from 'node:assert/strict';
import { PREVIEW_CSP, previewDoc, previewKind, runnable } from './canvas.ts';

assert.equal(previewKind('html', '<p>hi</p>'), 'html');
assert.equal(previewKind('', '  <!DOCTYPE html><html></html>'), 'html');
assert.equal(previewKind('xml', '<svg viewBox="0 0 1 1"></svg>'), 'svg');
assert.equal(previewKind('python', 'print(1)'), null);
assert.ok(runnable('Python') && runnable('bash') && !runnable('rust') && !runnable('html'));

// The policy always lands inside the head, before anything the page runs.
const policy = `content="${PREVIEW_CSP}"`;
const full = previewDoc('html', '<!doctype html><html><head><title>x</title></head><body><script>fetch("https://evil")</script></body></html>');
assert.ok(full.startsWith('<!doctype html><html><head><meta') && full.includes(policy), 'after <head>');
assert.ok(previewDoc('html', '<html lang="es"><body>x</body></html>').startsWith('<html lang="es"><head><meta'), 'a head is added');
assert.ok(previewDoc('html', '<p>bare</p>').includes(`${policy}></head><body><p>bare</p>`), 'a fragment is wrapped');
assert.ok(previewDoc('svg', '<svg></svg>').includes(policy), 'svg too');
// `<header>` is not `<head>`: a policy dropped inside the body would be ignored.
const withHeader = previewDoc('html', '<header>top</header><script>fetch("https://evil")</script>');
assert.ok(withHeader.indexOf(policy) < withHeader.indexOf('<header>') && withHeader.includes('<head><meta'), 'a page with <header> but no <head>');
assert.ok(previewDoc('html', '<html-viewer>x</html-viewer>').startsWith('<!doctype html><html><head><meta'), 'a custom <html-…> element is not <html>');
console.log('canvas: ok');

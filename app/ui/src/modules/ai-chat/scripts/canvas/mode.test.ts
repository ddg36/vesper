import assert from 'node:assert/strict';
import { slugOf, starterOf } from './mode.ts';

assert.equal(slugOf('Mi Página Rosa!'), 'mi-pagina-rosa');
assert.equal(slugOf('  '), 'canvas');
assert.equal(slugOf('hola', ['hola', 'hola-2']), 'hola-3');
assert.equal(slugOf('v1.a'), 'v1-a', 'a dot would read as a variant folder');
assert.match(starterOf('<b>x</b>'), /<title>&lt;b&gt;x&lt;\/b&gt;<\/title>/);
console.log('mode ok');

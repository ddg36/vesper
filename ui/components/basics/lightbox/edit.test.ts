// Run: node --experimental-strip-types ui/components/basics/lightbox/edit.test.ts
import assert from 'node:assert/strict';
import { NO_EDIT, cssTransform, edited, editedSize, rotate } from './edit.ts';

assert.equal(rotate(NO_EDIT, -1).turns, 3, 'left from 0 wraps to 3');
assert.equal(rotate(rotate(rotate(rotate(NO_EDIT, 1), 1), 1), 1).turns, 0, 'four right turns are none');
assert.ok(!edited(NO_EDIT) && edited({ ...NO_EDIT, flipY: true }));
assert.deepEqual(editedSize(800, 600, rotate(NO_EDIT, 1)), { width: 600, height: 800 });
assert.deepEqual(editedSize(800, 600, { turns: 2, flipX: true, flipY: false }), { width: 800, height: 600 });
assert.equal(cssTransform({ turns: 1, flipX: true, flipY: false }, 2, { x: 5, y: -3 }), 'translate(5px, -3px) scale(2) rotate(90deg) scale(-1, 1)');
console.log('lightbox edit: ok');

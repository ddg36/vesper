// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/markers.test.ts
import assert from 'node:assert/strict';
import { placed, splitMarkers, withoutMarkers } from './markers.ts';

assert.deepEqual(splitMarkers('compara [image 1] con [image 2] ya', 2), ['compara ', 1, ' con ', 2, ' ya']);
assert.deepEqual(splitMarkers('[image 1]', 1), [1]);
assert.deepEqual(splitMarkers('sin marcas', 2), ['sin marcas']);
assert.deepEqual(splitMarkers('mira [image 3] y [image 0]', 2), ['mira [image 3] y [image 0]'], 'a marker with no picture behind it stays text');
assert.deepEqual(splitMarkers('[image 1] y [image 1]', 1), [1, ' y ', 1], 'a picture can be named twice');
assert.deepEqual([...placed('a [image 2] b', 3)], [2]);
assert.equal(withoutMarkers('[image 1] es igual a [image 2] esta?'), 'es igual a esta?');
assert.equal(withoutMarkers('[image 1]'), '', 'only a mark: nothing left');
console.log('markers ok');

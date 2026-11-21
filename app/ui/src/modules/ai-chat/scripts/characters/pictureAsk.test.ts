import assert from 'node:assert/strict';
import { pictureAsk, withoutPictureAsk } from './pictureAsk.ts';

const reply = '*She laughs and runs into the waves.* "Come on!"\n<image>[safe] Rebecca, red bikini, laughing,\n beach, sunset</image>';
assert.equal(pictureAsk(reply), '[safe] Rebecca, red bikini, laughing, beach, sunset');
assert.equal(withoutPictureAsk(reply), '*She laughs and runs into the waves.* "Come on!"');
assert.equal(pictureAsk('No picture this time.'), null);
assert.equal(withoutPictureAsk('Still writing <image>[safe] Rebe'), 'Still writing', 'a line still being written is hidden too');
assert.equal(pictureAsk('<image> </image>'), null, 'an empty one asks nothing');
assert.equal(withoutPictureAsk('plain'), 'plain');
console.log('pictureAsk ok');

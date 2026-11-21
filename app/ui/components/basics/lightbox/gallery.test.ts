import assert from 'node:assert/strict';
import { galleryIndex, galleryKey, galleryStep, kindOfMedia } from './gallery.ts';

assert.equal(galleryStep(0, -1, 4), 0, 'never move beyond the first media');
assert.equal(galleryStep(3, 1, 4), 3, 'never move beyond the final media');
assert.equal(galleryStep(2, -1, 4), 1);
assert.equal(galleryStep(2, 1, 4), 3);
assert.equal(galleryStep(0, 1, 0), 0);
const items = [{src:'a.png'}, {src:'b.mp4'}, {src:'c.mp3'}];
assert.equal(galleryIndex(items, 'b.mp4'), 1);
assert.equal(galleryIndex(items, 'missing'), 0);
assert.equal(galleryIndex(items, 'a.png', 2), 2);
assert.equal(kindOfMedia('data:image/png;base64,a'), 'image');
assert.equal(kindOfMedia('data:video/mp4;base64,b'), 'video');
assert.equal(kindOfMedia('https://example.org/audio?id=1', 'audio/wav'), 'audio');
assert.equal(kindOfMedia('/file.wav?x=y'), 'audio');
assert.equal(kindOfMedia('/picture.webp?x=y'), 'image');
const keyboard = (key: string, mods: any = {}) => galleryKey({
  key, altKey:false,ctrlKey:false,metaKey:false,shiftKey:false,target:null,...mods,
});
assert.equal(keyboard('ArrowLeft'), -1);
assert.equal(keyboard('ArrowRight'), 1);
assert.equal(keyboard('ArrowRight',{ctrlKey:true}), null);
assert.equal(keyboard('ArrowLeft',{metaKey:true}), null);
assert.equal(keyboard('ArrowRight',{shiftKey:true}), null);
assert.equal(keyboard('Escape'), null);
console.log('shared media gallery ok');

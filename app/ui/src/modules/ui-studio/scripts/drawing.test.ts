import assert from 'node:assert/strict';
import { appendToPage, bbox, chaikin, collage, describe, imageEl, inPolygon, nodes, pictureOf, rdp, samePages, selectedPage, shapeD, toComponent, toSvg, translate, zoomAround, type El } from './drawing.ts';

const look = { color: 'currentColor', width: 4, opacity: 1, dash: false, glow: false, rotate: 0, flip: false };
const stroke: El = { ...look, id: 's', kind: 'stroke', brush: 'pencil', points: [{ x: 0, y: 0 }, { x: 5, y: 0.2 }, { x: 10, y: 0 }, { x: 10, y: 10 }] };

assert.deepEqual(rdp(stroke.points, 1), [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 'a near-straight point goes, the corner stays');
assert.ok(samePages([{ id: 'p1', name: '1', els: [stroke] }], [{ id: 'p1', name: '1', els: [{ ...stroke }] }]), 'local saves must preserve the undo stack');
assert.ok(!samePages([{ id: 'p1', name: '1', els: [] }], [{ id: 'p1', name: '1', els: [stroke] }]), 'a remote edit must replace stale drawing content');
const splitPages = [{ id: 'p1', name: '1', els: [] }, { id: 'p2', name: '2', els: [] }];
const updatedPages = appendToPage(splitPages, 'p1', stroke)!;
assert.deepEqual(updatedPages.map(p => p.els.length), [1, 0], 'switching pages while pen is active cannot move its stroke');
assert.equal(appendToPage(splitPages, 'missing', stroke), null, 'a removed page cannot receive an unfinished stroke');
assert.equal(selectedPage(updatedPages, 'p2')?.id, 'p2', 'copy the visible page only');
assert.equal(selectedPage(updatedPages, 'missing')?.id, 'p1', 'copy defaults to the first page without an active stage');
assert.equal(chaikin(stroke.points).length, 2 + 3 * 2, 'two points per segment plus both ends');

assert.ok(inPolygon({ x: 5, y: 5 }, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]));
assert.ok(!inPolygon({ x: 15, y: 5 }, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]));

assert.equal(shapeD('rect', { x: 10, y: 10 }, { x: 0, y: 0 }), 'M 0 0 L 10 0 L 10 10 L 0 10 Z', 'a box drawn backwards is the same box');
for (const s of ['ellipse', 'triangle', 'polygon', 'star', 'rhombus', 'heart', 'spiral'] as const) {
  const nums = shapeD(s, { x: 0, y: 0 }, { x: 100, y: 50 }).match(/-?\d+(\.\d+)?/g)!.map(Number);
  assert.ok(nums.every(n => n >= -0.1 && n <= 100.1), `${s} stays inside its box`);
  assert.ok(!shapeD(s, { x: 3, y: 3 }, { x: 3, y: 3 }).includes('NaN'), `${s}: a zero box draws no NaN`);
}

const moved = translate(stroke, 5, 5);
assert.equal(bbox(moved).x, bbox(stroke).x + 5);
assert.equal(stroke.points[0].x, 0, 'translate copies');

const z = zoomAround({ x: 0, y: 0, z: 1 }, 100, 100, 2);
assert.deepEqual(z, { z: 2, x: -100, y: -100 }, 'the point under the cursor stays put');

assert.match(nodes({ ...stroke, dash: true })[0].attrs['stroke-dasharray'] as string, /^8 6.4$/);
assert.equal(nodes({ ...stroke, brush: 'calligraphy' })[0].attrs.fill, 'currentColor', 'calligraphy is a filled outline');

const text: El = { ...look, id: 't', kind: 'text', at: { x: 0, y: 0 }, text: 'a <b>\nsecond', size: 20 };
const svg = toSvg([stroke, text], '#111', '#eee');
assert.ok(svg.startsWith('<svg xmlns='));
assert.ok(svg.includes('a &lt;b&gt;') && !svg.includes('<b>'), 'text is escaped');
assert.ok(svg.includes('color="#eee"'), 'currentColor resolves to the ink');

const tsx = toComponent([stroke, text]);
assert.match(tsx, /export function Drawing/);
assert.ok(tsx.includes('{"a <b>"}'), 'text in the component is a JS string');
assert.ok(!tsx.includes('dangerouslySetInnerHTML'), 'no filters, no defs');
assert.ok(toComponent([{ ...stroke, glow: true }]).includes('vd-glow'));

// A picture: its own size, moved like any element, drawn as <image>, never in a component.
const photo = imageEl('data:image/png;base64,AAAA', 300, 200, { x: 10, y: 20 });
assert.deepEqual(bbox(photo), { x: 10, y: 20, w: 300, h: 200 });
assert.deepEqual(bbox(translate(photo, 5, -5)), { x: 15, y: 15, w: 300, h: 200 });
assert.deepEqual([nodes(photo)[0].tag, nodes(photo)[0].attrs.href, nodes(photo)[0].attrs.width], ['image', 'data:image/png;base64,AAAA', 300]);
assert.ok(toSvg([photo], '#000', '#fff').includes('<image'));
assert.ok(!toComponent([photo, stroke]).includes('<image'), 'a component carries no raster');
// A picture of a page: edge to edge; a frame crops and is not drawn.
assert.deepEqual(pictureOf([photo]).area, { x: 10, y: 20, w: 300, h: 200 });
const crop: El = { ...look, id: 'f', kind: 'frame', label: 'crop', a: { x: 50, y: 50 }, b: { x: 150, y: 120 } };
const cropped = pictureOf([photo, crop]);
assert.deepEqual([cropped.area, cropped.els.length], [{ x: 50, y: 50, w: 100, h: 70 }, 1]);
assert.ok(toSvg(cropped.els, '#000', '#fff', cropped.area).startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="50 50 100 70"'), 'a crop has no margin');
console.log('drawing image ok');
// The crop wins over a screen frame; any frame crops when there is no crop.
const screen: El = { ...crop, id: 's', label: 'iPhone', a: { x: 0, y: 0 }, b: { x: 400, y: 800 } };
const cutting: El = { ...crop, id: 'c', label: 'crop', a: { x: 20, y: 30 }, b: { x: 60, y: 90 } };
assert.deepEqual(pictureOf([screen, photo, cutting]).area, { x: 20, y: 30, w: 40, h: 60 });
assert.equal(pictureOf([screen, photo, cutting]).els.length, 2, 'only the crop is left out');
console.log('drawing crop ok');

// Marks told in words, in the picture's pixels (its corner is 0,0); the picture itself is not a mark.
const arrow: El = { ...look, id: 'ar', kind: 'shape', shape: 'arrow', a: { x: 110, y: 70 }, b: { x: 60, y: 40 } };
const box: El = { ...look, id: 'bx', kind: 'shape', shape: 'rect', a: { x: 20, y: 30 }, b: { x: 50, y: 60 } };
const note: El = { ...look, id: 'nt', kind: 'text', at: { x: 115, y: 75 }, text: 'move\nthis', size: 14 };
assert.deepEqual(describe([photo, arrow, box, note], { x: 10, y: 20 }), [
  'arrow from (100, 50) to (50, 20)', 'rect around (10, 10)–(40, 40)', 'text "move this" at (105, 55)',
]);
assert.deepEqual(describe([photo], { x: 0, y: 0 }), []);
// A collage: rows no wider than the width, the next row under the tallest.
assert.deepEqual(collage([{ w: 1000, h: 500 }, { w: 1000, h: 800 }, { w: 600, h: 300 }], 2048, 16), [{ x: 0, y: 0 }, { x: 1016, y: 0 }, { x: 0, y: 816 }]);
const second = imageEl('data:image/png;base64,BBBB', 100, 50, { x: 320, y: 20 });
assert.deepEqual(describe([photo, second], { x: 10, y: 20 }), ['picture 1 over (0, 0)–(300, 200)', 'picture 2 over (310, 0)–(410, 50)'], 'a collage says where each picture is');
console.log('drawing words and collage ok');

// Voice + pointer: each phrase takes the strokes made since the one before.
import { pairSpeech } from './drawing.ts';
const born = new Map([['a', 1000], ['b', 2000], ['c', 5000], ['d', 9000]]);
assert.deepEqual(pairSpeech([{ text: 'a box here', at: 1800 }, { text: 'and an arrow', at: 6000 }], born, 0),
  [{ text: 'a box here', ids: ['a', 'b'] }, { text: 'and an arrow', ids: ['c'] }], 'b lags the voice by 200 ms: still the first phrase');
assert.deepEqual(pairSpeech([], born), []);
console.log('speech ok');

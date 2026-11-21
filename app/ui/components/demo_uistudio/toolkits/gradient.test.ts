import assert from 'node:assert/strict';
import { GRADIENT_INKS, gradientInk, imageEl, nodes, toComponent, toSvg, type El } from './model.ts';

const base = imageEl('data:image/png;base64,AAAA', 100, 90);
const stroke: El = {
  ...base, id: 'gradient-stroke', kind: 'stroke', brush: 'pencil',
  points: [{ x: 4, y: 6 }, { x: 45, y: 50 }],
  color: GRADIENT_INKS[0].value, glow: true,
};
assert.equal(GRADIENT_INKS.length, 3);
assert.equal(gradientInk(GRADIENT_INKS[0].value)?.id, 'sunset');
assert.equal(gradientInk('#ffffff'), undefined);
assert.equal(nodes(stroke)[0].attrs.stroke, GRADIENT_INKS[0].value);
assert.equal(nodes(stroke)[0].attrs.filter, 'url(#vd-glow)', 'glow still works with gradients');
for (const ink of GRADIENT_INKS) {
  const svg = toSvg([{ ...stroke, color: ink.value }], '#ffffff', '#000000');
  assert.ok(svg.includes(`id="vd-gradient-${ink.id}"`), `missing SVG paint server: ${ink.id}`);
  assert.ok(svg.includes(`stroke="${ink.value}"`), 'gradient must be referenced in exported SVG');
}
const tsx = toComponent([{ ...stroke, glow: false }]);
assert.ok(tsx.includes('vd-gradient-sunset'), 'generated TSX must include gradient definitions even without glow');
assert.ok(tsx.includes('dangerouslySetInnerHTML'), 'gradient definitions should be emitted');
console.log('drawing gradients ok');

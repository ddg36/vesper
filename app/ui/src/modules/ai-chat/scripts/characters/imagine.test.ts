// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/characters/imagine.test.ts
import assert from 'node:assert/strict';
import { albumDays, autoPicture, PICTURE, repliesSincePicture, captionLine, linesOf, wantsPicture, withinBudget } from './imagine.ts';

assert.deepEqual(wantsPicture('Can you please send me a picture of a cat'), { mode: 'free', subject: 'cat' });
assert.deepEqual(wantsPicture('Generate a picture of the Eiffel tower'), { mode: 'free', subject: 'Eiffel tower' });
assert.deepEqual(wantsPicture("Let's draw a painting of Mona Lisa"), { mode: 'free', subject: 'Mona Lisa' });
assert.equal(wantsPicture('send me a picture of you')?.mode, 'you');
assert.equal(wantsPicture('Rebecca, llama a tu herramienta send_picture (mode scene) para que vea dónde estás'), null);
assert.equal(wantsPicture('run `make picture` in the shell'), null);
assert.equal(wantsPicture('that view was picture-perfect, show it'), null);
assert.equal(wantsPicture('¿Me mandas una foto tuya?'), null, 'no verb right before: not a request');
assert.equal(wantsPicture('mándame una foto tuya, porfa')?.mode, 'you');
assert.equal(wantsPicture('hazme un dibujo de un dragón rojo')?.subject, 'un dragón rojo'.replace(/^un /, ''));
assert.equal(wantsPicture('envíame una selfie')?.mode, 'face');
assert.equal(wantsPicture('Nep, mándame una selfie tuya porfa')?.mode, 'face', 'a selfie of yours is a selfie');
assert.equal(wantsPicture('draw me a picture of the background')?.mode, 'background');
assert.equal(wantsPicture('dibuja una imagen de la escena')?.mode, 'background');
assert.equal(wantsPicture('I like your picture frame'), null);
assert.equal(wantsPicture('hola, ¿qué tal?'), null);

assert.equal(linesOf([{ name: 'Kaz', text: 'Hi\nthere' }, { name: 'Nep', text: 'Yo' }]), 'Kaz: Hi there\nNep: Yo');
assert.equal(captionLine('', 'a red fox', 'Kaz', 'Nep'), '[Kaz sends Nep a picture that contains: a red fox]');
const chatOf = (...roles: string[]) => roles.map(r => (r === 'pic' ? { role: 'custom', customType: PICTURE } : { role: r }));
assert.equal(repliesSincePicture(chatOf('user', 'assistant', 'pic', 'user', 'assistant', 'user', 'assistant')), 2);
assert.equal(repliesSincePicture(chatOf('user', 'assistant')), 1, 'no picture yet: every reply');
assert.equal(autoPicture({ auto_every: 3, auto_mode: 'scene' }, 2, false), null);
assert.equal(autoPicture({ auto_every: 3, auto_mode: 'scene' }, 3, false), 'scene');
// The director chooses: a new place its background (unless painted on its own), a strong feeling the face, else the scene.
assert.equal(autoPicture({ auto_every: 2, auto_mode: 'auto' }, 2, false, true), 'background');
assert.equal(autoPicture({ auto_every: 2, auto_mode: 'auto', auto_scene: true }, 2, false, true), 'scene', 'the place is painted already');
assert.equal(autoPicture({ auto_every: 2, auto_mode: 'auto' }, 2, true), 'face');
assert.equal(autoPicture({ auto_every: 2, auto_mode: 'auto' }, 2, false), 'scene');
assert.equal(autoPicture({ auto_every: 2, auto_mode: 'auto' }, 1, true), null, 'not due yet');
// The hourly budget: older than an hour does not count.
const hour = 3_600_000, now = 10 * hour;
assert.equal(withinBudget(2, now, [now - 10, now - 20]), false);
assert.equal(withinBudget(2, now, [now - 10, now - hour - 1]), true);
assert.equal(withinBudget(0, now, [now, now, now]), true, 'no budget');
assert.equal(autoPicture({ auto_every: 0, auto_selfie: true }, 1, true), 'face', 'a strong moment: a selfie');
assert.equal(autoPicture({ auto_every: 0, auto_selfie: true }, 0, true), null, 'not twice for one reply');
const days = albumDays(['old', 'a', 'b', 'c'], { a: { prompt: 'x', at: 1 }, b: { prompt: 'y', at: 2 }, c: { prompt: 'z', at: 100 } }, at => (at < 50 ? 'mon' : 'tue'));
assert.deepEqual(days.map(d => [d.day, d.items.map(i => i.file)]), [['tue', ['c']], ['mon', ['b', 'a']], [null, ['old']]], 'newest first, by day, the undated last');
console.log('imagine ok');

{
  const { bothWays } = await import('./imagine.ts');
  assert.deepEqual(bothWays('best quality, nsfw, explicit, girl', 'lowres, nsfw, nude'), ['nsfw'], 'a word both asked for and left out');
  assert.deepEqual(bothWays('(masterpiece:1.2), cat', 'masterpiece, dog'), ['masterpiece'], 'weights do not hide it');
  assert.deepEqual(bothWays('cat', 'dog'), []);
}

{
  const { familyOf } = await import('./imagine.ts');
  assert.equal(familyOf('Pony/ponyMadness_v30.safetensors')?.family, 'Pony');
  assert.equal(familyOf('Illustrious/waiIllustriousSDXL_v160.safetensors')?.family, 'Illustrious', 'Illustrious first, though SDXL is in the name');
  assert.equal(familyOf('novaAnimeAM_v40.safetensors')?.family, 'Illustrious');
  assert.equal(familyOf('mystery.safetensors'), null);
}

{
  const { forChat, familyOf } = await import('./imagine.ts');
  const mine = { nsfw: true, writer: 'writer', comfy_model: 'pony' };
  assert.deepEqual(forChat(mine, { writer: 'tool', comfy_model: null, nsfw_ceiling: 'suggestive' }), { nsfw: true, writer: 'tool', comfy_model: 'pony', nsfw_ceiling: 'suggestive' });
  assert.equal(forChat(mine, { nsfw_ceiling: 'safe' })?.nsfw, false, 'safe: NSFW off in that chat');
  assert.equal(familyOf('Pony/ponyMadness_v30.safetensors')?.explicit, 'rating_explicit');
  assert.equal(familyOf('flux1-dev.safetensors')?.family, 'Flux');
  console.log('forChat ok');
}

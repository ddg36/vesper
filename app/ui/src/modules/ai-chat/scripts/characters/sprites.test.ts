// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/characters/sprites.test.ts
import assert from 'node:assert/strict';
import { affinity, emotionColor, isJolt, isStrong, pitchOf, timeSkip, valence, weatherOf, chubPacks, chubPath, emoteOf, emotionOf, moodOf, motionOf, packLabels, spriteFor, spriteLinks, spriteOf, spritesInZip } from './sprites.ts';

assert.equal(emotionOf('*She smiles warmly and laughs.* "Welcome!"'), 'joy');
assert.equal(emotionOf('*Sus ojos se llenan de lágrimas.* "Lo siento…"'), 'sadness', 'the act outweighs the words');
assert.equal(emotionOf('*blushes* "N-no way!"'), 'embarrassment');
assert.equal(emotionOf('*Seraphina gruñe, furiosa.*'), 'anger');
assert.equal(emotionOf('"Fine."'), 'neutral');
assert.equal(emotionOf('*Se queda con los ojos como platos.*'), 'surprise');
assert.equal(emotionOf('*Un tono trágico.*'), 'sadness');
assert.equal(emotionOf('She is careful.'), 'neutral', 'careful is not caring');

assert.deepEqual(spriteOf({ happy: 'h', default: 'd' }, '*grins*'), { emotion: 'joy', id: 'h' }, 'a pack with other names');
assert.deepEqual(spriteOf({ neutral: 'n' }, '*cries*'), { emotion: 'neutral', id: 'n' }, 'no sad sprite: the neutral one');
assert.deepEqual(spriteOf({ anger: 'a', joy: 'j' }, '*laughs, then glares and shouts*'), { emotion: 'anger', id: 'a' });
assert.equal(spriteOf({}, '*cries*').id, undefined, 'no pack: the portrait');

const chub = { data: { extensions: { chub: { expressions: { expressions: { joy: 'https://x/joy.png', fear: '' } }, background_image: 'https://x/bg.jpg' } } } };
assert.deepEqual(spriteLinks(chub), { emotions: [{ label: 'joy', src: { url: 'https://x/joy.png' } }], background: { url: 'https://x/bg.jpg' } }, 'empty ones skipped');
const v3 = { spec: 'chara_card_v3', data: { assets: [
  { type: 'icon', uri: 'embeded://assets/icon/main.png', name: 'main' },
  { type: 'emotion', uri: 'embeded://assets/emotion/Happy.png', name: 'Happy' },
  { type: 'emotion', uri: '__asset:2', name: 'sad' },
  { type: 'background', uri: 'https://x/room.png', name: 'room' },
] } };
assert.deepEqual(spriteLinks(v3, { 'chara-ext-asset_:2': 'AAAA' }), {
  emotions: [{ label: 'happy', src: { zip: 'assets/emotion/Happy.png' } }, { label: 'sad', src: { b64: 'AAAA' } }],
  background: { url: 'https://x/room.png' },
});
assert.deepEqual(spriteLinks({ data: {} }), { emotions: [], background: undefined });
assert.deepEqual(spriteLinks({ data: { extensions: { chub: { expressions: { version: '1', compressed: 'https://x/pack.zip', is_default: true, expressions: null } } } } }).emotions, [], "a pack's zip is not a sprite");
assert.deepEqual(spriteLinks({ extensions: { chub: { expressions: { joy: 'https://x/j.png' } } } }).emotions.map(e => e.label), ['joy'], 'a bare map, at the top');

assert.deepEqual(spritesInZip(['joy.png', 'pack/Anger.webp', '__MACOSX/._joy.png', 'readme.txt', 'other/joy.png']).map(s => s.label), ['joy', 'anger']);
assert.equal(chubPath('https://chub.ai/characters/supremedraco/Neptune?x=1'), 'supremedraco/Neptune');
assert.equal(chubPath('https://example.com/a/b'), null);
assert.deepEqual(packLabels({ Happy: 'h', joy: 'j', blush: 'b' }), ['joy', 'embarrassment'], 'one name per emotion');
assert.equal(spriteFor({ happy: 'h', neutral: 'n' }, 'joy'), 'h');
assert.equal(spriteFor({ neutral: 'n' }, 'anger'), 'n');
{
  const pack = { joy: 'j1', 'joy#2': 'j2', 'joy#3': 'j3', neutral: 'n', 'neutral#2': 'n2' };
  assert.deepEqual(packLabels(pack), ['joy', 'neutral'], 'variations are one emotion to the model');
  assert.equal(spriteFor(pack, 'joy', 'entry-a'), spriteFor(pack, 'joy', 'entry-a'), 'one turn keeps its picture');
  const seen = new Set(Array.from({ length: 12 }, (_, i) => spriteFor(pack, 'joy', `entry-${i}`)));
  assert.ok(seen.size > 1 && [...seen].every(id => ['j1', 'j2', 'j3'].includes(id!)), 'turns take turns among the variations');
  assert.ok(['n', 'n2'].includes(spriteFor(pack, 'anger', 'x')!), 'a missing emotion: one of neutral\'s');
  assert.ok(['j1', 'j2', 'j3'].includes(spriteOf(pack, 'jajaja qué feliz estoy', 'e1').id!));
}
assert.deepEqual([motionOf('surprise'), motionOf('anger'), motionOf('neutral')], ['jump', 'shake', 'fade']);
assert.deepEqual([emoteOf('anger'), emoteOf('neutral')], ['💢', '']);
assert.deepEqual([moodOf('joy'), moodOf('fear'), moodOf('neutral')], ['happy', 'surprised', 'neutral']);
const packs = chubPacks({ expressions: { version: 'Nep', expressions: { joy: 'https://x/j.png' } }, alt_expressions: { nept: { version: 'nept', expressions: { joy: 'https://x/j2.png', anger: 'https://x/a2.png' } } } });
assert.deepEqual(packs.map(p => [p.name, p.emotions.length]), [['Nep', 1], ['nept', 2]]);
assert.deepEqual([weatherOf('*La lluvia golpea la ventana.*'), weatherOf('Thunder rolls.'), weatherOf('Sakura petals fall'), weatherOf('Hi')], ['rain', 'storm', 'petals', 'none']);
assert.ok(timeSkip('*A la mañana siguiente, despiertas.*') && timeSkip('Hours later, she returns.') && !timeSkip('Later!'));
assert.deepEqual([valence('love'), valence('anger'), valence('neutral')], [1, -1, 0]);
assert.equal(affinity([]), 50);
assert.ok(affinity(['love', 'joy', 'love']) > 60 && affinity(['anger', 'anger']) < 40);
assert.equal(affinity(Array(30).fill('love')), 100, 'kept within 0-100');
assert.ok(isStrong('love') && !isStrong('neutral') && isJolt('surprise') && !isJolt('joy'));
assert.match(emotionColor('anger'), /^hsl\(0 /);
assert.equal(pitchOf('Neptune'), pitchOf('Neptune'));
assert.ok(pitchOf('Aqua') >= 220 && pitchOf('Aqua') < 520);
console.log('sprites ok');

{
  const { spriteFor, wornOutfit, baseLabel, outfitOf } = await import('./sprites.ts');
  const pack = { joy: 'j', neutral: 'n', 'joy@kimono': 'jk', 'neutral@kimono': 'nk', 'anger#2@kimono': 'ak2' };
  assert.equal(baseLabel('anger#2@kimono'), 'anger');
  assert.equal(outfitOf('anger#2@kimono'), 'kimono');
  assert.equal(spriteFor(pack, 'joy', '', 'kimono'), 'jk', 'its outfit first');
  assert.equal(spriteFor(pack, 'fear', '', 'kimono'), 'nk', 'in the outfit: its neutral before other clothes');
  assert.equal(spriteFor(pack, 'joy'), 'j', 'no outfit: the card\'s own');
  assert.equal(spriteFor(pack, 'anger', '', 'kimono'), 'ak2');
  const outfits = { kimono: { when: 'festival, shrine' }, beach: { when: 'beach, playa' }, night: { when: 'bed', nsfw: true } };
  assert.equal(wornOutfit(outfits, undefined, 'At the summer festival', false), 'kimono');
  assert.equal(wornOutfit(outfits, undefined, 'en la playa', false), 'beach');
  assert.equal(wornOutfit(outfits, undefined, 'in bed', false), '', 'intimate: NSFW only');
  assert.equal(wornOutfit(outfits, undefined, 'in bed', true), 'night');
  assert.equal(wornOutfit(outfits, 'default', 'at the beach', false), '', 'the chat picked its own clothes');
  assert.equal(wornOutfit(outfits, 'beach', 'at the shrine', false), 'beach', 'the chat\'s pick wins');
  console.log('outfits ok');
}

{
  const { spriteLinks } = await import('./sprites.ts');
  const wyvern = { sprite_set: { sprites: [{ emotion: 'joy', url: 'https://x/joy.png' }] }, sprite_sets: [{ sprites: [{ name: 'Anger', imageURL: 'https://x/anger.png' }] }], backgroundURL: 'https://x/bg.png' };
  const got = spriteLinks(wyvern);
  assert.deepEqual(got.emotions.map(e => e.label).sort(), ['anger', 'joy']);
  assert.deepEqual(got.background, { url: 'https://x/bg.png' });
  console.log('wyvern sprites ok');
}

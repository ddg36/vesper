import assert from 'node:assert/strict';
import { bookFrom, cardFrom, cardUrl, resolveMacros, cardFromCharx, cardFromPng, cardPng, cardV2, cardV3, crc32, entryFrom, fromBase64, isPng, jsonKind, pngTexts, splitTags, toBase64, withPngTexts, worldFile, zipEntries } from './card.ts';

assert.equal(crc32(new TextEncoder().encode('IEND')), 0xae426082, 'the PNG CRC');
assert.equal(fromBase64(toBase64('Seraphina — ñandú 🌿')), 'Seraphina — ñandú 🌿', 'base64 keeps UTF-8');

// A 1×1 PNG (signature, IHDR, IDAT, IEND).
const tiny = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
assert.ok(isPng(tiny));
assert.equal(cardFromPng(tiny), null, 'a plain picture has no card');

const v1 = { name: 'Seraphina', description: '{{char}} guards the forest.', personality: 'kind', first_mes: '*You wake.*', mes_example: '<START>\n{{user}}: Hi', talkativeness: '0.7', fav: true };
const fromV1 = cardFrom(v1);
assert.equal(fromV1.name, 'Seraphina');
assert.equal(fromV1.data.talkativeness, 0.7);
assert.equal(fromV1.favorite, true);
assert.equal(jsonKind(v1), 'card');

const v2 = {
  spec: 'chara_card_v2', spec_version: '2.0',
  data: {
    name: 'Aqua', description: 'A goddess.', first_mes: 'Hi!', alternate_greetings: ['Yo!', 3], tags: [' konosuba ', 'goddess'],
    extensions: { talkativeness: '0.9', fav: false, depth_prompt: { prompt: 'Aqua cries a lot.', depth: 2, role: 'system' }, chub: { id: 7 } },
    character_book: { name: 'Axel', entries: [{ keys: ['Axel'], content: 'Axel is a town.', insertion_order: 5, enabled: true, extensions: { position: 4, depth: 1, role: 1, selectiveLogic: 3, probability: 60 } }] },
    nickname: 'Useless',
  },
};
const aqua = cardFrom(v2);
assert.deepEqual(aqua.data.alternate_greetings, ['Yo!'], 'only text greetings');
assert.deepEqual(aqua.data.tags, ['konosuba', 'goddess']);
assert.deepEqual(aqua.data.depth_prompt, { prompt: 'Aqua cries a lot.', depth: 2, role: 'system' });
assert.deepEqual(aqua.data.extensions, { chub: { id: 7 }, card_extras: { nickname: 'Useless' } }, 'what vesper does not read is kept');
assert.deepEqual(aqua.book?.entries[0], { keys: ['Axel'], secondary_keys: [], logic: 'and_all', content: 'Axel is a town.', comment: '', constant: false, enabled: true,
  case_sensitive: false, whole_words: true, position: 'at_depth', depth: 1, role: 'user', order: 5, probability: 60 });

// Out and back in: the same card.
const out = cardV2(aqua.name, aqua.data, true, aqua.book);
assert.equal(out.spec, 'chara_card_v2');
assert.equal(out.name, 'Aqua', 'V1 fields on top for old readers');
assert.equal(out.data.extensions.fav, true);
const back = cardFrom(out);
assert.deepEqual(back.data.depth_prompt, aqua.data.depth_prompt);
assert.deepEqual(back.book?.entries, aqua.book?.entries, 'the lorebook survives the trip');
assert.equal((cardV3(aqua.name, aqua.data).data as any).nickname, 'Useless', 'V3 gives back its own fields');

// Into a picture and out of it, twice (the old chunks are replaced, not doubled).
const png = cardPng(tiny, aqua.name, aqua.data, false, aqua.book);
assert.ok(isPng(png));
const again = cardPng(png, 'Aqua 2', aqua.data);
assert.equal(Object.keys(pngTexts(again)).sort().join(), 'ccv3,chara');
assert.equal(cardFromPng(again)?.name, 'Aqua 2');
assert.equal(cardFromPng(png)?.book?.entries.length, 1);
assert.deepEqual(pngTexts(withPngTexts(tiny, { note: 'hi' })), { note: 'hi' });

// SillyTavern's lorebook file, both ways.
const stBook = { name: 'Eldoria', entries: { 0: { uid: 0, key: ['forest'], keysecondary: ['night'], content: 'Wolves.', order: 50, position: 1, disable: true, selectiveLogic: 2, useProbability: false, probability: 10 } } };
assert.equal(jsonKind(stBook), 'book');
const book = bookFrom(stBook, 'x')!;
assert.deepEqual(book.entries[0], { keys: ['forest'], secondary_keys: ['night'], logic: 'not_any', content: 'Wolves.', comment: '', constant: false, enabled: false,
  case_sensitive: false, whole_words: true, position: 'after_char', depth: 4, role: 'system', order: 50, probability: 100 });
assert.deepEqual(bookFrom(worldFile(book), 'x')!.entries, book.entries, 'a lorebook file survives the trip');
assert.equal(entryFrom({ keys: ['a'], content: 'b', position: 'before_char' }).position, 'before_char', 'V2 spec position names');

assert.deepEqual(splitTags(['Fantasy', 'oc', 'oc', ' new '], [{ name: 'fantasy' }]), { existing: ['fantasy'], fresh: ['oc', 'new'] });
assert.throws(() => cardFrom({ description: 'no name' }), /card.no_name/);

// A CharX: a zip with card.json (stored) and its icon.
const enc = new TextEncoder();
function zip(files: Record<string, Uint8Array>): Uint8Array {
  const locals: number[] = [], parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const n = enc.encode(name);
    const head = new Uint8Array(30 + n.length);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, 0x04034b50, true); hv.setUint32(18, data.length, true); hv.setUint32(22, data.length, true); hv.setUint16(26, n.length, true);
    head.set(n, 30);
    locals.push(at);
    parts.push(head, data);
    at += head.length + data.length;
    const c = new Uint8Array(46 + n.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, n.length, true); cv.setUint32(42, locals[locals.length - 1], true);
    c.set(n, 46);
    central.push(c);
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, central.length, true); ev.setUint16(10, central.length, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, at, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}
const charx = zip({
  'card.json': enc.encode(JSON.stringify({ spec: 'chara_card_v3', data: { name: 'Megumin', description: 'Explosions.', assets: [{ type: 'icon', name: 'main', uri: 'embeded://assets/icon/main.png' }] } })),
  'assets/icon/main.png': tiny,
});
assert.deepEqual([...zipEntries(charx).keys()], ['card.json', 'assets/icon/main.png']);
const fromZip = await cardFromCharx(charx);
assert.equal(fromZip.card.name, 'Megumin');
assert.deepEqual(fromZip.picture, tiny);
const jpegCharx = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, ...charx]);
const fromJpeg = await cardFromCharx(jpegCharx);
assert.equal(fromJpeg.card.name, 'Megumin', 'a zip behind a JPEG (RisuRealm)');
assert.deepEqual(fromJpeg.picture, tiny);

assert.equal(cardUrl('https://chub.ai/characters/tentyr/Seraphina'), 'https://avatars.charhub.io/avatars/tentyr/Seraphina/chara_card_v2.png');
assert.equal(cardUrl('https://www.characterhub.org/characters/a/b?x=1'), 'https://avatars.charhub.io/avatars/a/b/chara_card_v2.png');
assert.equal(cardUrl('https://realm.risuai.net/character/1234-abcd'), 'https://realm.risuai.net/api/v1/download/png-v3/1234-abcd?non_commercial=true');
assert.equal(cardUrl('https://character-tavern.com/character/sokaze/chloe'), 'https://cards.character-tavern.com/sokaze/chloe.png?action=download');
assert.equal(cardUrl('https://pygmalion.chat/character/fac8ab89-019a'), 'https://server.pygmalion.chat/api/export/character/fac8ab89-019a/v2');
assert.equal(cardUrl('https://app.wyvern.chat/characters/_zUBRhV9W3q'), 'https://api.wyvern.chat/characters/_zUBRhV9W3q');
assert.equal(cardUrl(' https://x.org/card.png '), 'https://x.org/card.png', 'any other link as it is');

assert.equal(resolveMacros('{{char}} greets {{ User }}. <BOT> and <user>.', 'Aqua', 'Ana'), 'Aqua greets Ana. Aqua and Ana.');

{
  const { chatToSt, chatToText } = await import('./card.ts');
  const st = chatToSt([{ name: 'Sera', isUser: false, text: 'Welcome.', at: 0 }, { name: 'Ana', isUser: true, text: 'Hi', at: 1000 }], 'Ana', 'Sera');
  const [head, first, second] = st.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(head.character_name, 'Sera');
  assert.deepEqual([first.is_user, second.is_user, second.mes], [false, true, 'Hi']);
  assert.equal(chatToText([{ name: 'Ana', text: 'Hi' }]), 'Ana: Hi\n');
}

{
  const { swapSides } = await import('./card.ts');
  assert.equal(swapSides('{{char}} loves {{ User }}.'), '{{user}} loves {{char}}.');
}

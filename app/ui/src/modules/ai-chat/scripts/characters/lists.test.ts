import assert from 'node:assert/strict';
import { cardTokens, found, listView, nextTagState, sorted, type Entity, type Tag } from './filters.ts';
import { attribute, catchUp, roleOf, chatLines, greetingsFirst, lastSaid, mentioned, personaFor, speakers, spokenSinceUser, type Member } from './group.ts';

const e = (id: string, name: string, patch: Partial<Entity> = {}): Entity =>
  ({ kind: 'character', id, name, favorite: false, avatar: null, data: {}, tags: [], uses: 0, created_at: 0, last_used_at: null, ...patch });
const all = [
  e('s', 'Seraphina', { favorite: true, tags: ['fan'], created_at: 3, uses: 5, data: { description: 'Guardiana del bosque', creator: 'tentyr' } }),
  e('a', 'Aqua', { tags: ['fan', 'kono'], created_at: 1, uses: 9, last_used_at: 50, data: { description: 'x'.repeat(400) } }),
  e('m', 'megumin', { tags: ['kono'], created_at: 2 }),
  e('g', 'Party', { kind: 'group', tags: ['kono'] }),
];
const tags: Tag[] = [{ id: 'fan', name: 'Fantasy', color: '', folder: 'none', position: 0 }, { id: 'kono', name: 'KonoSuba', color: '#ff0000', folder: 'closed', position: 1 }];
const names = new Map(tags.map(t => [t.id, t.name]));

assert.ok(found(all[0], 'guardiána', names), 'accents and case do not matter');
assert.ok(found(all[0], 'TENTYR', names) && found(all[1], 'konosuba', names), 'creator and tag names');
assert.ok(!found(all[0], 'aqua', names));
assert.deepEqual(sorted(all, 'name_asc').map(x => x.id), ['a', 'm', 'g', 's']);
assert.deepEqual(sorted(all, 'most_chats').map(x => x.id).slice(0, 2), ['a', 's']);
assert.deepEqual(sorted(all, 'recent')[0].id, 'a');
assert.deepEqual(sorted(all, 'favorites')[0].id, 's');
assert.deepEqual(sorted(all, 'most_tokens')[0].id, 'a');
assert.deepEqual(sorted(all, 'random', 7).map(x => x.id), sorted(all, 'random', 7).map(x => x.id), 'a seed keeps the order');
assert.equal(cardTokens('Ana', { description: 'x'.repeat(40) }).permanent, Math.ceil(44 / 4));

const base = { query: '', sort: 'name_asc' as const, tags: {}, folder: null };
const top = listView(all, tags, base);
assert.deepEqual(top.rows.map(x => x.id), ['s'], 'a closed folder hides its cards at the top');
assert.deepEqual(top.folders.map(f => [f.id, f.count]), [['kono', 3]]);
assert.deepEqual(listView(all, tags, { ...base, folder: 'kono' }).rows.map(x => x.id), ['a', 'm', 'g'], 'inside the folder');
const open = tags.map(t => ({ ...t, folder: t.folder === 'closed' ? 'open' as const : t.folder }));
assert.equal(listView(all, open, base).rows.length, 4, 'an open folder hides nothing');
assert.deepEqual(listView(all, open, { ...base, tags: { kono: 'exclude' } }).rows.map(x => x.id), ['s']);
assert.deepEqual(listView(all, open, { ...base, tags: { fan: 'include', kono: 'include' } }).rows.map(x => x.id), ['a']);
assert.deepEqual(listView(all, open, { ...base, groupsOnly: true }).rows.map(x => x.id), ['g']);
assert.equal(nextTagState(undefined), 'include');
assert.equal(nextTagState('include'), 'exclude');
assert.equal(nextTagState('exclude'), undefined);

const members: Member[] = [
  { id: 'm', name: 'Misaka Mikoto', muted: false, talkativeness: 0 },
  { id: 'k', name: 'Kuroko', muted: false, talkativeness: 0 },
  { id: 'r', name: 'Ruiko', muted: true, talkativeness: 1 },
];
assert.deepEqual(mentioned('hey mikoto!', members), ['m'], 'a part of the name, as a word');
assert.deepEqual(mentioned('Misa? Railgun?', members), [], 'never a part of a word');
const turn = { strategy: 'natural' as const, members, text: 'Kuroko, Ruiko, help!', lastSpeaker: null, allowSelf: false, spoken: [], rand: () => 0.5 };
assert.deepEqual(speakers(turn), ['k'], 'named and awake; Ruiko is muted');
assert.deepEqual(speakers({ ...turn, text: 'Kuroko, again', lastSpeaker: 'k' }).length, 1, 'not their own message: someone else at random');
assert.notDeepEqual(speakers({ ...turn, text: 'Kuroko, again', lastSpeaker: 'k' }), ['k']);
assert.deepEqual(speakers({ ...turn, text: 'Kuroko, again', lastSpeaker: 'k', allowSelf: true }), ['k'], 'unless self replies are allowed');
const chatty = members.map(m => ({ ...m, talkativeness: m.id === 'm' ? 0.9 : 0 }));
assert.deepEqual(speakers({ ...turn, members: chatty, text: 'anyone?' }), ['m'], 'talkative enough');
assert.deepEqual(speakers({ ...turn, strategy: 'list' }), ['m', 'k']);
assert.deepEqual(speakers({ ...turn, strategy: 'manual' }), []);
assert.equal(speakers({ ...turn, strategy: 'manual', empty: true }).length, 1);
assert.deepEqual(speakers({ ...turn, strategy: 'pooled', spoken: ['m'] }), ['k'], 'the one who has not spoken');

const said = [
  { role: 'custom', customType: 'vesper-greeting', details: { id: 'm', name: 'Misaka Mikoto' } },
  { role: 'user' },
  { role: 'custom', customType: 'vesper-speaker', details: { id: 'k', name: 'Kuroko' } },
  { role: 'assistant' },
  { role: 'toolResult' },
  { role: 'assistant' },
  { role: 'custom', customType: 'vesper-speaker', details: { id: 'm', name: 'Misaka Mikoto' } },
  { role: 'assistant' },
];
assert.deepEqual(attribute(said, null).map(w => w?.name ?? null), ['Misaka Mikoto', null, null, 'Kuroko', null, 'Kuroko', null, 'Misaka Mikoto']);
assert.deepEqual(attribute([{ role: 'user' }, { role: 'assistant' }], { id: 's', name: 'Seraphina' })[1], { id: 's', name: 'Seraphina' }, 'alone: the character');
assert.deepEqual(spokenSinceUser(said), ['k', 'm']);

const filed = [{ role: 'user' }, { role: 'custom', customType: 'vesper-greeting' }, { role: 'custom', customType: 'vesper-greeting' }, { role: 'assistant' }];
assert.deepEqual(greetingsFirst(filed).map(m => m.role), ['custom', 'custom', 'user', 'assistant'], 'greetings shown before the first message');
assert.equal(greetingsFirst([{ role: 'user' }, { role: 'assistant' }]).length, 2);

const personas = [{ id: 'me', favorite: true, data: {} }, { id: 'knight', favorite: false, data: { links: ['c1', 'g1'] } }, { id: 'bard', favorite: false, data: {} }];
assert.equal(personaFor(personas, 'bard', 'c1')?.id, 'bard', "the chat's lock wins");
assert.equal(personaFor(personas, null, 'g1')?.id, 'knight');
assert.equal(personaFor(personas, 'gone', 'c9')?.id, 'me', 'the default');

const plain = (m: any) => m.text ?? '';
const log = chatLines([
  { role: 'user', text: 'Hi' },
  { role: 'custom', customType: 'vesper-greeting', details: { id: 's', name: 'Sera' }, text: 'Welcome.' },
  { role: 'custom', customType: 'vesper-speaker', details: { id: 'a', name: 'Aqua' } },
  { role: 'assistant', text: 'Yo!' },
] as any, null, 'Ana', plain);
assert.deepEqual(log.map(l => `${l.name}:${l.text}`), ['Sera:Welcome.', 'Ana:Hi', 'Aqua:Yo!'], 'greeting first, markers out, speakers named');

const vnLog = [{ role: 'user' }, { role: 'custom', customType: 'vesper-speaker' }, { role: 'assistant' }, { role: 'custom', customType: 'note' }];
assert.deepEqual(lastSaid(vnLog as any).map((m: any) => m.customType ?? m.role), ['vesper-speaker', 'assistant', 'note'], 'the last line with its speaker');
assert.equal(lastSaid([{ role: 'custom', customType: 'note' }] as any).length, 1);

const stage = [
  { role: 'custom', customType: 'vesper-said', details: { id: 'n', name: 'Neptune', role: 'assistant' }, text: 'Nep nep!' },
  { role: 'custom', customType: 'vesper-said', details: { role: 'user', name: 'Kaz' }, text: 'Hola a todas' },
  { role: 'custom', customType: 'vesper-said', details: { id: 'a', name: 'Aqua', role: 'assistant' }, text: 'Worship me!' },
];
const lineOf = (m: any) => m.text;
assert.deepEqual(stage.map(m => roleOf(m as any)), ['assistant', 'user', 'assistant']);
assert.deepEqual(attribute(stage as any, null).map(w => w?.id ?? null), ['n', null, 'a'], 'stage lines name their speaker');
assert.equal(catchUp(stage as any, { id: 'n', name: 'Neptune' }, 'Kaz', lineOf, false), '[Kaz]: Hola a todas\n\n[Aqua]: Worship me!', 'since Neptune last spoke');
const first = catchUp(stage as any, { id: 'a', name: 'Aqua' }, 'Kaz', lineOf, true);
assert.ok(first.startsWith('[Neptune]: Nep nep!') && first.includes('[Aqua (you)]: Worship me!'), 'a new mind hears everything');
assert.equal(catchUp(stage as any, { id: 'a', name: 'Aqua' }, 'Kaz', lineOf, false), "(…Aqua's turn.)");
const scene = [...stage, { role: 'custom', customType: 'vesper-said', details: { role: 'narrator', name: 'Narrator' }, text: 'A storm begins.' }];
assert.equal(roleOf(scene[3] as any), 'narrator');
assert.equal(catchUp(scene as any, { id: 'a', name: 'Aqua' }, 'Kaz', lineOf, false), '[Narrator]: A storm begins.', 'the narrator sets the scene');

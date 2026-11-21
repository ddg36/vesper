// Run: node --experimental-strip-types pi-extension/characters.test.ts
// The pure parts, then a fake Pi and a fake vesper: the card's prompt
// replaces Pi's (keeping it where {{original}} says), depth notes land in the
// context, a card without tools turns them off, a group reply gets its
// speaker marker, a chat without a character changes nothing.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { characterGreet, characterSaid, characterTurn, forcedHead, greetingsAsReplies, greetingsFirst, withSampling, GREETING, installCharacters, recentTexts, SPEAKER, userTurns, withInjections, expandMacros, withMacros } from './characters.ts';

const msg = (role: string, text: string) => ({ type: 'message', message: { role, content: [{ type: 'text', text }] } });
const entries = [{ type: 'custom_message', customType: GREETING, content: 'Hello traveler.' }, msg('user', 'Hi'), msg('assistant', 'Welcome.'), { type: 'custom', customType: 'x' }];
assert.deepEqual(recentTexts(entries, 'Where am I?'), ['Hello traveler.', 'Hi', 'Welcome.', 'Where am I?']);
assert.deepEqual(recentTexts(entries, 'Where am I?', 2), ['Welcome.', 'Where am I?']);
assert.equal(userTurns(entries, 'Where am I?'), 2, 'the prompt counts once');
assert.equal(userTurns([...entries, msg('user', 'Where am I?')], 'Where am I?'), 2, 'already in the branch');

const list = ['a', 'b', 'c'].map(t => ({ role: 'user', content: t }));
const notes = withInjections(list, [{ depth: 0, role: 'system', text: 'last' }, { depth: 2, role: 'system', text: 'two' }, { depth: 9, role: 'system', text: 'top' }], 1);
assert.deepEqual(notes.map((m: any) => m.content), ['top', 'a', 'two', 'b', 'c', 'last']);
assert.equal(withInjections(list, []), list, 'nothing to put in: the same array');
const calling = [...list, { role: 'assistant', content: [{ type: 'toolCall', id: 't' }] }, { role: 'toolResult', content: 'sent' }];
assert.deepEqual(withInjections(calling, [{ depth: 0, role: 'system', text: 'last' }], 1).map((m: any) => (typeof m.content === 'string' ? m.content : m.role)), ['a', 'b', 'c', 'last', 'assistant', 'sent'], 'a tool call going on: the note stays after the person');

const model = { api: 'openai-completions', provider: 'llama', id: 'gemma' };
const greeted: any[] = greetingsAsReplies([{ role: 'custom', customType: GREETING, content: 'Hello traveler.', timestamp: 5 }, { role: 'user', content: 'Hi' }], model);
assert.equal(greeted[0].role, 'assistant');
assert.deepEqual(greeted[0].content, [{ type: 'text', text: 'Hello traveler.' }]);
assert.equal(greeted[0].model, 'gemma');

assert.deepEqual(withSampling({ model: 'g', temperature: 0.7 }, 'openai-completions', { temperature: 1.1, min_p: 0.05 }), { model: 'g', temperature: 1.1, min_p: 0.05 });
assert.equal(withSampling({ model: 'g' }, 'anthropic-messages', { temperature: 1.1 }), undefined, 'other APIs keep their own');
assert.equal(withSampling({ model: 'g' }, 'openai-completions', null), undefined);

const sent: any[] = [];
const fakePi = { sendMessage: (m: any, o: any) => sent.push({ m, o }) };
assert.deepEqual(characterGreet(fakePi, { greetings: [{ id: 'c', name: 'Seraphina', text: 'Hello.' }, { text: '  ' }] }), { greeted: 1 });
assert.equal(sent[0].o.deliverAs, 'nextTurn', 'with the first message, not held until a turn ends');
{
  const lines: any[] = [];
  const stage = { sendMessage: (m: any, o: any) => lines.push({ m, o }) };
  assert.deepEqual(characterSaid(stage, { role: 'assistant', speaker: 'a', name: 'Aqua', text: ' Hi! ' }), { said: true });
  assert.deepEqual([lines[0].m.customType, lines[0].m.content, lines[0].m.details.role, lines[0].m.details.id, lines[0].o.triggerTurn], ['vesper-said', 'Hi!', 'assistant', 'a', false], 'written now, the stage never answers');
  assert.deepEqual(characterSaid(stage, { text: '   ' }), { said: false });
}
const filed = [{ role: 'user', content: 'Hi' }, { role: 'custom', customType: GREETING, content: 'Hello.' }, { role: 'custom', customType: 'x', content: 'marker' }];
assert.deepEqual(greetingsFirst(filed).map((m: any) => m.content), ['Hello.', 'Hi', 'marker'], 'the greeting before the first message');
const alone = filed.slice(0, 1);
assert.equal(greetingsFirst(alone), alone, 'nothing to move: the same array');
assert.deepEqual(await characterTurn(fakePi, { speaker: 'm', name: 'Megumin', trigger: true }), { speaker: 'm', triggered: true });
assert.equal(sent[1].m.customType, SPEAKER);
assert.equal(sent[1].m.content, '[Megumin speaks next]');
assert.equal(sent[1].o.triggerTurn, true);

// A fake vesper: a group chat with tools off, and then a chat without a character.
let asked: any = null;
let answer: any = { active: true, group: true, speaker: { id: 'm', name: 'Megumin' }, tools: false, system: '{{original}}\n\nYou are Megumin.', injections: [{ depth: 0, role: 'system', text: '[Write the next reply only as Megumin.]' }] };
const server = createServer((req, res) => {
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => { asked = { auth: req.headers.authorization, url: req.url, body: JSON.parse(body) }; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(answer)); });
});
await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
process.env.VESPER_URL = `http://127.0.0.1:${(server.address() as any).port}`;
process.env.VESPER_TOKEN = 'tok';
const handlers: Record<string, (e: any, ctx: any) => Promise<any>> = {};
let tools = ['read', 'bash', 'canvas'];
const pi = { on: (name: string, h: any) => (handlers[name] = h), getActiveTools: () => tools, setActiveTools: (t: string[]) => (tools = t), sendMessage: () => {} };
installCharacters(pi);
const ctx = { sessionManager: { getBranch: () => entries }, model };

await characterTurn(pi, { speaker: 'm', name: 'Megumin' });
const out = await handlers.before_agent_start({ prompt: 'Explosion?', systemPrompt: 'PI PROMPT' }, ctx);
assert.equal(asked.auth, 'Bearer tok');
assert.equal(asked.url, '/api/ai-chat/pi/roleplay');
assert.equal(asked.body.speaker, 'm', 'the speaker the app chose');
assert.equal(asked.body.user_turns, 2);
assert.equal(out.systemPrompt, 'PI PROMPT\n\nYou are Megumin.');
assert.equal(out.message.customType, SPEAKER, 'a group reply says who speaks');
assert.deepEqual(tools, [], 'tools off for this card');
const context = await handlers.context({ messages: [{ role: 'user', content: 'Explosion?' }] }, ctx);
assert.equal(context.messages[1].content, '[Write the next reply only as Megumin.]');

// A reply started without a message (a group's next speaker) skips before_agent_start: its prompt comes now, forced on the run.
answer = { active: true, group: true, speaker: { id: 'a', name: 'Aqua' }, tools: false, system: 'You are Aqua.', injections: [{ depth: 0, role: 'system', text: '[Only as Aqua.]' }] };
await characterTurn(pi, { speaker: 'a', name: 'Aqua', trigger: true }, ctx);
assert.equal(asked.body.speaker, 'a', 'the next speaker asked for before the turn starts');
const run = await handlers.context_with_system({ messages: [{ role: 'system', content: '', toolsAdded: [] }, { role: 'user', content: 'x' }, { role: 'system', content: 'diff' }] }, ctx);
assert.deepEqual(run.messages.map((m: any) => m.content), ['You are Aqua.', 'x'], 'one head with the speaker\'s prompt');
assert.equal((await handlers.context({ messages: [{ role: 'user', content: 'x' }] }, ctx)).messages[1].content, '[Only as Aqua.]', 'and its notes');
await handlers.agent_end({}, ctx);
assert.equal(await handlers.context_with_system({ messages: [{ role: 'system', content: 'PI' }] }, ctx), undefined, 'released when the run ends');
assert.deepEqual(forcedHead([{ role: 'system', content: 'a', toolsAdded: [1] }, { role: 'user' }], 'B')[0], { role: 'system', content: 'B', toolsAdded: [1], timestamp: forcedHead([{ role: 'system', content: 'a', toolsAdded: [1] }], 'B')[0].timestamp });

answer = { active: false };
const plain = await handlers.before_agent_start({ prompt: 'ls', systemPrompt: 'PI PROMPT' }, ctx);
assert.equal(plain, undefined, 'no character: Pi as it is');
assert.deepEqual(tools, ['read', 'bash', 'canvas'], 'its tools back');
assert.equal(await handlers.context({ messages: [{ role: 'user', content: 'ls' }] }, { model: null }), undefined);
server.close();
console.log('characters extension ok');

// Macros as vesper fills them (the same cases as crate characters/prompt.rs macros_fill_names_and_leave_original).
const sera = { char: 'Seraphina', user: 'Ana', group: 'Seraphina, Aqua', solo: true };
assert.equal(expandMacros('{{char}} greets {{User}}. <BOT> and <USER>. {{original}}', sera, new Date(), () => 0), 'Seraphina greets Ana. Seraphina and Ana. {{original}}');
assert.equal(expandMacros('{{random::tea::coffee}} or {{random:a, b}}{{// a note}}', sera, new Date(), len => len - 1), 'coffee or b');
assert.equal(expandMacros('{{charIfNotGroup}} {{unknown}}', sera), 'Seraphina {{unknown}}');
assert.equal(expandMacros('{{isodate}} {{isotime}}', sera, new Date(2026, 9, 3, 7, 5)), '2026-10-03 07:05');
const typed = [
  { role: 'user', content: 'hi {{char}}, I am {{user}}' },
  { role: 'custom', customType: 'vesper-system', content: '{{char}} speaks French to {{user}}.' },
  { role: 'assistant', content: [{ type: 'text', text: 'Hello {{user}}!' }] },
  { role: 'assistant', content: [{ type: 'toolCall', id: 't', name: 'write' }, { type: 'text', text: 'writing {{user}}.hbs' }] },
  { role: 'toolResult', content: [{ type: 'text', text: '<p>{{user}}</p>' }] },
];
const filled: any[] = withMacros(typed, sera);
assert.deepEqual(filled.slice(0, 3).map(m => typeof m.content === 'string' ? m.content : m.content[0].text), ['hi Seraphina, I am Ana', 'Seraphina speaks French to Ana.', 'Hello Ana!']);
assert.equal(filled[3], typed[3], 'a tool call stays as written');
assert.equal(filled[4], typed[4], "a tool's result stays as it is (a template is no macro)");
assert.equal(withMacros([{ role: 'user', content: 'plain' }], sera).length, 1);

{
  const { pictureAllowed } = await import('./characters.ts');
  assert.equal(pictureAllowed(5, 4, 'and then?'), false, 'one picture per scene');
  assert.equal(pictureAllowed(6, 4, 'and then?'), true, 'a turn later, again');
  assert.equal(pictureAllowed(5, 4, 'mándame otra foto'), true, 'asked for: always');
  assert.equal(pictureAllowed(5, 4, 'show me your new dress'), true);
}

{
  const { toolsKept } = await import('./characters.ts');
  const all = ['read', 'bash', 'edit', 'write', 'send_picture'];
  assert.deepEqual(toolsKept(all, false), ['send_picture'], 'pure role-play: its pictures only');
  assert.deepEqual(toolsKept(all, true), all, 'tools on: all of them');
  assert.deepEqual(toolsKept(all, true, ['read', 'bash']), ['read', 'bash', 'send_picture'], 'its own list, and its pictures');
}

{
  const { didWhat } = await import('./characters.ts');
  assert.equal(didWhat('bash', { command: 'ls -la  /tmp' }), 'ls -la /tmp');
  assert.equal(didWhat('write', { path: 'notes/todo.md', content: 'x' }), 'notes/todo.md', 'a file: its path, not its content');
  assert.equal(didWhat('other', { a: 1 }), '{"a":1}');
}

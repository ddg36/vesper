// Run: node --experimental-strip-types pi-extension/messages.test.ts
import assert from 'node:assert/strict';
import { COMMENT, editedContent, editorTextForUser, composeMessageText, forModel, inPlace, MARK, merged, SENTINEL, SYSTEM, installMessages, textOf, withoutMarks, forInspection, atSentenceEnd, withoutEcho, joinedReplies, LIVE_TOKENS, withNewParagraph, originsOf } from './messages.ts';
import { IMAGE } from './characters.ts';

const reply = [{ type: 'thinking', thinking: 'She is happy.' }, { type: 'toolCall', id: 't' }, { type: 'text', text: 'Hi!' }];
assert.deepEqual(editedContent(reply, 'Hello!'), [{ type: 'thinking', thinking: 'She is happy.' }, { type: 'toolCall', id: 't' }, { type: 'text', text: 'Hello!' }], 'the text changes, the rest stays');
assert.deepEqual(editedContent(reply, undefined, 'She is shy.')[0], { type: 'thinking', thinking: 'She is shy.' }, 'the thinking changes');
assert.equal(editedContent(reply, 'x', '').some((b: any) => b.type === 'thinking'), false, 'an empty thinking goes');
assert.equal(editedContent('plain', 'new'), 'new', "a person's string message");
assert.equal(composeMessageText('Original', 'New', 'replace'), 'New');
assert.equal(composeMessageText('Original', 'New', 'append'), 'Original\n\nNew');
assert.equal(composeMessageText('Original', 'New', 'prepend'), 'New\n\nOriginal');
assert.throws(() => composeMessageText('Original', '', 'append'), /message.empty/);
assert.throws(() => composeMessageText('Original', 'New', 'invalid' as any), /invalid_edit_mode/);

assert.equal(merged('One, two,', 'three.'), 'One, two, three.');
assert.equal(merged('One, two, three, four,', 'One, two, three, four, five.'), 'One, two, three, four, five.', 'llama.cpp gave the start back');
assert.equal(merged('Hi', ', you!'), 'Hi, you!');

const msgs = [
  { role: 'user', content: 'a' },
  { role: 'custom', customType: COMMENT, content: 'only for me' },
  { role: 'custom', customType: SYSTEM, content: 'Answer in French.' },
  { role: 'assistant', content: [{ type: 'text', text: 'b' }] },
  { role: 'custom', customType: 'vesper-note', content: 'injected after' },
  { role: 'custom', customType: MARK, content: '' },
];
const seen = forModel(msgs);
assert.deepEqual(seen.map(m => m.role), ['user', 'system', 'assistant', 'custom'], 'comments and marks out, a literal system message');
assert.deepEqual(seen[1].content, [{ type: 'text', text: 'Answer in French.' }]);
assert.equal(forModel(msgs, true).at(-1).role, 'assistant', 'continuing: the reply last, to be continued');
const marked = forModel(msgs, false, true);
assert.equal(marked[1].content[0].text, `${SENTINEL}Answer in French.`, 'OpenAI-compatible: marked, to be placed later');
const payload = { model: 'g', messages: [{ role: 'system', content: 'head' }, { role: 'user', content: 'a' }, { role: 'user', content: [{ type: 'text', text: `${SENTINEL}Answer in French.` }] }, { role: 'assistant', content: 'b' }] };
assert.deepEqual(inPlace(payload).messages.map((m: any) => m.role), ['system', 'user', 'system', 'assistant'], 'a system message where it stands');
assert.equal(inPlace(payload).messages[2].content, 'Answer in French.');
assert.equal(inPlace({ messages: [{ role: 'user', content: 'x' }] }), undefined, 'nothing marked: unchanged');

// The actions, on a fake Pi and session.
const sent: any[] = [];
const entries: any[] = [];
const appended: any[] = [];
const handlers: Record<string, ((event: any, ctx: any) => any)[]> = {};
const fakePi = { on: (name: string, f: any) => { (handlers[name] ??= []).push(f); }, sendMessage: (m: any, o: any) => sent.push({ m, o }), appendEntry: (t: string, d: any) => appended.push({ t, d }) };
const session = {
  leaf: 'a1',
  getBranch: () => entries,
  getEntry: (id: string) => entries.find(e => e.id === id),
  appendContextEdit: (targetId: string, replacement: any) => entries.push({ type: 'context_edit', id: `e${entries.length}`, targetId, replacement }),
  branch(id: string) { this.leaf = id; },
};
entries.push({ type: 'message', id: 'u1', message: { role: 'user', content: 'hello' } }, { type: 'message', id: 'a1', message: { role: 'assistant', content: reply } });
const tools = installMessages(fakePi);
const ctx = { sessionManager: session };
await tools.run('message-edit', { targetId: 'a1', text: 'Edited!' }, ctx);
assert.equal(textOf(entries.at(-1).replacement.content), 'Edited!', 'a context edit with the new text');
assert.equal(sent.at(-1).m.customType, MARK, 'Pi refreshes its context');
assert.equal(editorTextForUser(ctx, 'u1'), 'hello', 'original user text');
await tools.run('message-edit', { targetId: 'u1', mode: 'append', text: 'Second paragraph.' }, ctx);
assert.equal(editorTextForUser(ctx, 'u1'), 'hello\n\nSecond paragraph.', 'read effective edited content');
await tools.run('message-edit', { targetId: 'u1', mode: 'prepend', text: 'First paragraph.' }, ctx);
assert.equal(editorTextForUser(ctx, 'u1'), 'First paragraph.\n\nhello\n\nSecond paragraph.', 'incremental edits compose');
assert.equal(entries.find(e => e.id === 'u1').message.content, 'hello', 'original Pi entry must remain unchanged');
await tools.run('message-edit', { targetId: 'u1', mode: 'restore' }, ctx);
assert.equal(editorTextForUser(ctx, 'u1'), 'hello', 'restore original without rewriting history');
assert.deepEqual(appended.at(-1).d, { restored: 'u1', shown: 'u1' });
await tools.run('message-hide', { targetId: 'u1' }, ctx);
assert.equal(entries.at(-1).replacement, null, 'hidden: out of the context');
await tools.run('message-hide', { targetId: 'u1', hidden: false }, ctx);
assert.equal(entries.at(-1).replacement.content, 'hello', 'shown again as it was');
await tools.run('message-regenerate', {}, ctx);
assert.equal(session.leaf, 'u1', "back to the person's message");
assert.deepEqual([sent.at(-1).m.customType, sent.at(-1).o.triggerTurn], [MARK, true], 'a turn with no new message');
await tools.run('message-insert', { kind: 'system', text: 'Be brief.' }, ctx);
assert.deepEqual([sent.at(-1).m.customType, sent.at(-1).o.triggerTurn], [SYSTEM, false]);
await assert.rejects(tools.run('message-insert', { kind: 'comment', text: '  ' }, ctx));
await tools.run('message-insert', { kind: 'image', text: '[Aqua sends a picture: a lake]', details: { file: 'f1', hidden: true } }, ctx);
assert.deepEqual([sent.at(-1).m.customType, sent.at(-1).m.details.file], ['vesper-image', 'f1']);
assert.equal(forModel([{ role: 'custom', customType: 'vesper-image', content: 'x', details: { hidden: true } }]).length, 0, 'a hidden picture never reaches the model');
await tools.run('message-insert', { kind: 'image-state', targetId: 'i1', files: ['f1', 'f2'], at: 1 }, ctx);
assert.deepEqual(appended.at(-1), { t: 'vesper-image-state', d: { target: 'i1', files: ['f1', 'f2'], at: 1 } }, 'a picture swiped');
assert.deepEqual(editedContent([{ type: 'image', data: 'x' }, { type: 'text', text: 'look' }], 'look [a cat]', undefined, false), [{ type: 'text', text: 'look [a cat]' }], 'a picture replaced by its caption');
const pic = (details: any) => ({ role: 'custom', customType: IMAGE, content: '[Nep sends a picture]', details });
assert.equal(withoutMarks([pic({}), pic({ hidden: true }), pic({ tool: true })]).length, 1, "a tool's picture is in its result already");
const inspected: any = forInspection({ messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${'A'.repeat(4096)}` } }] }] });
assert.equal(inspected.messages[0].content[0].text, 'hi');
assert.match(inspected.messages[0].content[1].image_url.url, /^\[picture, \d+ KB\]$/, "a picture's bytes stay out of the inspector");

// Life: a step goes on from the character's own words, a new paragraph begun; a reply of its own, cut at a sentence.
assert.equal(atSentenceEnd('She walks on. The wind is cold. Then she sa'), 'She walks on. The wind is cold.');
assert.equal(atSentenceEnd('*She smiles.* "Fine!" she says, and'), '*She smiles.* "Fine!"');
assert.equal(atSentenceEnd('One long thought with no end yet'), 'One long thought with no end yet', 'no end: kept whole');
assert.equal(withoutEcho('Miso slept. ', 'Miso slept. Then she woke.'), ' Then she woke.');
assert.equal(withoutEcho('Miso slept.', 'Then she woke.'), 'Then she woke.');
const said = (text: string) => ({ role: 'assistant', content: [{ type: 'text', text }] });
assert.deepEqual(joinedReplies([{ role: 'user', content: 'hi' }, said('One.'), said('Two.'), { role: 'user', content: 'x' }, said('Three.')]).map(m => textOf(m.content)), ['hi', 'One.\n\nTwo.', 'x', 'Three.'], 'replies in a row read as one');
const calling = { role: 'assistant', content: [{ type: 'toolCall', id: 't' }] };
assert.equal(joinedReplies([said('One.'), calling]).length, 2, 'a tool call is no plain reply');
entries.length = 0;
entries.push({ type: 'message', id: 'u9', message: { role: 'user', content: 'go' } }, { type: 'message', id: 'a9', message: { role: 'assistant', content: [{ type: 'text', text: 'Bulma walks into the forest.' }] } });
const live: any = await tools.run('message-continue', { live: true }, ctx);
assert.deepEqual([live.continuing, live.live, sent.at(-1).m.details.live], ['a9', true, true]);
const [before] = handlers.before_provider_request;
const step = await before({ payload: { messages: [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'Bulma walks into the forest.' }], max_tokens: 4000 } }, { model: { api: 'openai-completions' } });
assert.equal(step.messages.at(-1).content, 'Bulma walks into the forest.\n\n', 'its own words, a new paragraph begun');
assert.deepEqual([step.max_tokens, step.ignore_eos], [LIVE_TOKENS, undefined], 'it ends when it will');
assert.deepEqual(withNewParagraph({ role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'Hi. ' }] }).content[1], { type: 'text', text: 'Hi.\n\n' });
assert.equal(await before({ payload: { messages: [] } }, { model: { api: 'anthropic-messages' } }), undefined, 'other APIs: nothing');
entries.push({ type: 'message', id: 'a10', message: { role: 'assistant', content: [{ type: 'text', text: 'Bulma walks into the forest. Birds sing above her. She stops by a str' }] } });
await handlers.agent_end[0]({}, ctx);
assert.equal(textOf(entries.at(-1).replacement.content), 'Birds sing above her.', 'its new words only, to a sentence end');
assert.equal(entries.find(e => e.id === 'a9').message.content[0].text, 'Bulma walks into the forest.', 'the reply it went on from stays as it was');

// Continue after an edit: the edited final text is the assistant prefill, not a new user prompt.
entries.length = 0;
entries.push({ type: 'message', id: 'u11', message: { role: 'user', content: 'continue please' } }, { type: 'message', id: 'a11', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'old plan' }, { type: 'text', text: 'First line.' }] } });
await tools.run('message-edit', { targetId: 'a11', text: 'First line edited.', thinking: '' }, ctx);
await tools.run('message-continue', { targetId: 'a11' }, ctx);
assert.equal(sent.at(-1).m.customType, MARK, 'continue starts with a hidden mark, not a user prompt');
assert.equal(sent.at(-1).m.details.continue, 'a11', 'the mark names the reply being continued');
const continuedStep = await before({ payload: { messages: [{ role: 'user', content: 'continue please' }, { role: 'assistant', content: [{ type: 'thinking', thinking: 'stale' }, { type: 'text', text: 'First line.' }] }] } }, { model: { api: 'openai-completions' } });
assert.deepEqual(continuedStep.messages.at(-1).content, [{ type: 'text', text: 'First line edited.\n\n' }], 'the edited text replaces the stale reply and its thinking goes');
assert.equal(continuedStep.max_tokens, undefined, 'a normal continue does not cap the turn like a life step');
entries.push({ type: 'message', id: 'a12', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'new' }, { type: 'text', text: ' Second line.' }] } });
await handlers.agent_end[0]({}, ctx);
assert.equal(textOf(entries.at(-2).replacement.content), 'First line edited. Second line.', 'the continuation joins the edited reply');
assert.equal(entries.at(-1).replacement, null, 'the separate continuation leaves the conversation');

// The inspector: why each message is there, and the entry behind it.
const req = { messages: [
  { role: 'system', content: 'You are Nep.' },
  { role: 'assistant', content: 'Hi! Nep here.' },
  { role: 'user', content: 'hello' },
  { role: 'user', content: '[Speak Spanish.]' },
  { role: 'system', content: 'End with PIÑA.' },
  { role: 'user', content: '[Nep sends a picture: a lake]' },
  { role: 'assistant', content: 'Fine.', tool_calls: [{ function: { name: 'send_picture' } }] },
  { role: 'tool', content: 'sent' },
] };
const branch = [
  { type: 'custom_message', id: 'g1', customType: 'vesper-greeting', content: 'Hi! Nep here.' },
  { type: 'message', id: 'u1', message: { role: 'user', content: 'helo' } },
  { type: 'context_edit', id: 'e1', targetId: 'u1', replacement: { content: 'hello' } },
  { type: 'custom_message', id: 's1', customType: SYSTEM, content: 'End with PIÑA.' },
  { type: 'custom_message', id: 'p1', customType: IMAGE, content: '[Nep sends a picture: a lake]' },
];
assert.deepEqual(originsOf(req, branch, [{ depth: 0, role: 'system', text: '[Speak Spanish.]', source: 'language' }]), [
  { kind: 'prompt' }, { kind: 'greeting', entryId: 'g1' }, { kind: 'you', entryId: 'u1' }, { kind: 'language' },
  { kind: 'inserted', entryId: 's1' }, { kind: 'picture', entryId: 'p1' }, { kind: 'tool_call' }, { kind: 'tool_result' },
]);
console.log('messages ok');

{
  const { withNewParagraph, withMarker } = await import('./messages.ts');
  assert.equal(withNewParagraph({ role: 'assistant', content: 'She sleeps. ' }, 'Three days later.').content, 'She sleeps.\n\n*Three days later.*\n\n', 'a time jump opens the paragraph');
  assert.equal(withMarker('She wakes up.', 'Three days later.'), '*Three days later.*\n\nShe wakes up.');
  assert.equal(withMarker('*Three days later.* She wakes.', 'Three days later.'), '*Three days later.* She wakes.', 'already there: once');
  assert.equal(withMarker('', 'Later.'), '', 'no words, no jump alone');
  console.log('time jumps ok');
}

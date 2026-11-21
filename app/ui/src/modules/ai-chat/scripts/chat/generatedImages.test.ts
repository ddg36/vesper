import assert from 'node:assert/strict';
import { generatedReplyImages, isGeneratedImageTool } from './generatedImages.ts';
import { mergeTurns, type Message, type ToolRun } from './transcript.ts';

const assistant = (content: Message['content']): Message => ({ role: 'assistant', content });
const image = (data: string) => ({ type: 'image', mimeType: 'image/png', data });
const call = (id: string, name = 'codex_image_generate') => ({ type: 'toolCall' as const, id, name, arguments: { prompt: 'office portrait' } });
const completed = (id: string, data: string, isError = false): Message => ({
  role: 'toolResult', toolCallId: id, isError,
  content: [{ type: 'text', text: 'Saved image.' }, image(data)],
});
const actual = mergeTurns([
  assistant([call('a')]),
  assistant([{ type: 'text', text: 'Here is your office portrait.' }]),
])[0];
assert.deepEqual(generatedReplyImages(actual, new Map([['a', completed('a', 'AAA')]]), {}), ['data:image/png;base64,AAA']);
assert.ok(isGeneratedImageTool('codex.image_generate'));
assert.ok(isGeneratedImageTool('codex_image_generate'));
assert.ok(isGeneratedImageTool('vesper_codex_image_generate'));
assert.deepEqual(generatedReplyImages(assistant([call('pi', 'vesper_codex_image_generate')]), new Map([['pi', completed('pi', 'AAA')]]), {}), ['data:image/png;base64,AAA']);
assert.equal(isGeneratedImageTool('read'), false);
assert.deepEqual(generatedReplyImages(assistant([call('a', 'read')]), new Map([['a', completed('a', 'AAA')]]), {}), [], 'a file read does not promote its image');
assert.deepEqual(generatedReplyImages(assistant([call('a')]), new Map([['a', completed('a', 'AAA', true)]]), {}), [], 'errors do not promote images');
const run: ToolRun = { name: 'codex_image_generate', args: {}, status: 'done', output: '', images: ['data:image/png;base64,BBB'] };
assert.deepEqual(generatedReplyImages(assistant([call('b')]), new Map(), { b: run }), ['data:image/png;base64,BBB']);
assert.deepEqual(generatedReplyImages(assistant([call('b')]), new Map([['b', completed('b', 'AAA')]]), { b: run }), ['data:image/png;base64,AAA'], 'persisted result takes precedence');
assert.deepEqual(generatedReplyImages(assistant([call('a'), call('a'), call('b')]), new Map([['a', completed('a', 'AAA')], ['b', completed('b', 'BBB')]]), {}), ['data:image/png;base64,AAA', 'data:image/png;base64,BBB']);
assert.deepEqual(generatedReplyImages(assistant([{ type: 'text', text: 'unrelated' }]), new Map([['a', completed('a', 'AAA')]]), {}), [], 'do not leak images between turns');
assert.deepEqual(generatedReplyImages({ role: 'user', content: [call('a')] }, new Map([['a', completed('a', 'AAA')]]), {}), []);
console.log('Generated images in assistant messages: ok');

import assert from 'node:assert/strict';
import { imageFor, stateOf } from './avatar.ts';

const images = { ready: 'r', speaking: 's', 'speaking:happy': 'sh' };
assert.equal(imageFor(images, 'speaking', 'happy'), 'sh', 'the exact pair');
assert.equal(imageFor(images, 'speaking', 'sad'), 's', 'else the state');
assert.equal(imageFor(images, 'thinking', 'neutral'), 'r', 'else ready');
assert.equal(imageFor({}, 'thinking', 'neutral'), null, 'none: the face drawn in code');

const said = (content: any, extra = {}) => ({ role: 'assistant', content, ...extra });
assert.equal(stateOf({ busy: true, tools: { a: { status: 'running' } }, messages: [] }, false), 'working', 'a tool running');
assert.equal(stateOf({ busy: true, tools: {}, messages: [said([{ type: 'thinking' }])] }, false), 'thinking');
assert.equal(stateOf({ busy: true, tools: {}, messages: [said([{ type: 'thinking' }, { type: 'text' }])] }, false), 'speaking', 'writing its answer');
assert.equal(stateOf({ busy: true, tools: {}, messages: [{ role: 'user', content: 'hi' }] }, false), 'thinking', 'nothing yet: thinking');
assert.equal(stateOf({ busy: false, tools: {}, messages: [said([], { errorMessage: 'Connection error.' })] }, false), 'error');
assert.equal(stateOf({ busy: false, tools: {}, messages: [said([{ type: 'text' }])] }, true), 'listening', 'the person typing');
assert.equal(stateOf({ busy: false, tools: {}, messages: [] }, false), 'ready');
assert.equal(stateOf({ busy: false, tools: {}, messages: [said([], { errorMessage: 'Request was aborted', stopReason: 'aborted' })] }, false), 'ready', 'a turn the person stopped is not an error');
console.log('avatar ok');

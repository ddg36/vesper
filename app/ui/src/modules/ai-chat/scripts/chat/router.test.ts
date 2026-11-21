// node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/router.test.ts
import assert from 'node:assert/strict';
import { isLocal, route, turnCost, weigh } from './router.ts';

const qwen = { provider: 'llama-cpp', id: 'qwen', baseUrl: 'http://localhost:8080/v1', input: ['text'], contextWindow: 32_000 };
const claude = { provider: 'anthropic', id: 'sonnet', baseUrl: 'https://api.anthropic.com', input: ['text', 'image'], contextWindow: 200_000, cost: { input: 3, output: 15 } };
const gpt = { provider: 'openai', id: 'gpt', baseUrl: 'https://api.openai.com/v1', input: ['text', 'image'], contextWindow: 400_000, cost: { input: 1, output: 8 } };
const models = [claude, qwen, gpt];
const base = { models, current: qwen, weight: 'small' as const, needed: 5_000, images: false, spent: 0, budget: 1, scores: {} };

assert.deepEqual([isLocal(qwen), isLocal(claude), isLocal({ provider: 'x', id: 'y' })], [true, false, true]);
assert.equal(weigh({ text: 'fix the typo in the footer', files: 0, images: 0 }), 'small');
assert.equal(weigh({ text: 'refactoriza el módulo de pagos', files: 0, images: 0 }), 'big');
assert.equal(weigh({ text: 'Refactor auth', files: 0, images: 0 }), 'big');
assert.equal(weigh({ text: 'look', files: 30_000, images: 0 }), 'big');

const pick = (over: object) => { const r = route({ ...base, ...over }); return r && `${r.model.id}:${r.why}`; };
assert.equal(pick({}), 'qwen:small');
assert.equal(pick({ weight: 'big' }), 'sonnet:big');
assert.equal(pick({ weight: 'big', cloud: 'openai/gpt' }), 'gpt:big', 'the cloud model the person likes');
assert.equal(pick({ weight: 'big', spent: 1.2 }), 'qwen:budget', 'out of budget: local');
assert.equal(pick({ needed: 40_000 }), 'sonnet:window', 'too big for the local window');
assert.equal(pick({ images: true }), 'sonnet:images', 'the local model cannot see');
assert.equal(pick({ scores: { 'llama-cpp/qwen': { ok: 1, bad: 5 } } }), 'sonnet:untrusted');
assert.equal(pick({ scores: { 'llama-cpp/qwen': { ok: 1, bad: 2 } } }), 'qwen:small', 'too few turns to judge');
assert.equal(pick({ models: [qwen] , weight: 'big' }), 'qwen:big', 'no cloud: local anyway');
assert.equal(pick({ models: [qwen], images: true }), null, 'nothing can see');
assert.equal(turnCost([{ role: 'assistant', usage: { cost: { total: 9 } } }, { role: 'user' }, { role: 'assistant', usage: { cost: { total: 0.25 } } }, { role: 'toolResult' }, { role: 'assistant', usage: { cost: { total: 0.5 } } }]), 0.75);
console.log('router ok');

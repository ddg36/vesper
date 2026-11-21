import assert from 'node:assert/strict';
import { messageText, newStep, nextStep, progress, resultOf, ROLES, sharedFolders, soFar, type Step, teamSteps } from './missions.ts';

const step = (patch: Partial<Step>): Step => ({ ...newStep(), ...patch });
assert.deepEqual(progress([step({ status: 'done' }), step({}), step({ status: 'done' }), step({ status: 'blocked' })]), { done: 2, total: 4, pct: 50 });
assert.deepEqual(progress([]), { done: 0, total: 0, pct: 0 });
assert.equal(messageText([{ type: 'thinking', text: 'hmm' }, { type: 'text', text: 'Done.' }, { type: 'text', text: 'RESULT: ok' }]), 'Done.\nRESULT: ok', 'thinking left out');
assert.equal(resultOf('I wrote the parser.\n\n**RESULT:** parser in `src/p.ts`, 12 tests green'), 'parser in `src/p.ts`, 12 tests green', 'the RESULT line, bold or not');
assert.equal(resultOf('Primero esto.\nRESULTADO: listo el motor'), 'listo el motor', 'in Spanish too');
assert.equal(resultOf('RESULT: first\nmore\nRESULT: last'), 'last', 'the last one counts');
assert.equal(resultOf('no line here, just words '.repeat(30), 20).length, 20, 'else the start of the answer, cut');
const folders: Record<string, string> = { a: '/repo', b: '/repo', c: '/other' };
assert.deepEqual(sharedFolders([step({ chat_id: 'a', status: 'doing' }), step({ chat_id: 'b', status: 'doing' }), step({ chat_id: 'c', status: 'doing' })], id => folders[id]),
  [{ folder: '/repo', chats: ['a', 'b'] }], 'two chats writing in one folder');
assert.deepEqual(sharedFolders([step({ chat_id: 'a', status: 'doing' }), step({ chat_id: 'b', status: 'done' })], id => folders[id]), [], 'only steps being worked on');
assert.deepEqual(sharedFolders([step({ chat_id: 'a', status: 'doing' }), step({ chat_id: 'a', status: 'doing' })], id => folders[id]), [], 'one chat with two steps is one writer');
// An agent team: a step per role, in order, handed round the open chats.
const team = teamSteps(['a', 'b'], role => `${role}: do it`);
assert.deepEqual(team.map(s => [s.title.split(':')[0], s.chat_id]), ROLES.map((r, i) => [r, ['a', 'b'][i % 2]]));
assert.deepEqual(teamSteps([], r => r).map(s => s.chat_id), [null, null, null, null]);
// Autopilot: the next step waits while one is being worked on or stuck.
assert.equal(nextStep(team)?.title, 'architect: do it');
assert.equal(nextStep([{ ...team[0], status: 'doing' }, ...team.slice(1)]), null);
assert.equal(nextStep([{ ...team[0], status: 'blocked' }, ...team.slice(1)]), null);
const after = [{ ...team[0], status: 'done' as const, result: 'plan in 3 files' }, { ...team[1], status: 'done' as const, result: 'built' }, ...team.slice(2)];
assert.equal(nextStep(after)?.title, 'reviewer: do it');
assert.equal(nextStep(after.map(s => ({ ...s, status: 'done' as const }))), null, 'all done: nothing left');
assert.equal(soFar(after, after[2]), '- architect: plan in 3 files\n- builder: built');
assert.equal(soFar(after, after[0]), '');
console.log('missions ok');

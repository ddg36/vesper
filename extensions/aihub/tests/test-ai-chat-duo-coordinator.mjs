import assert from 'node:assert/strict';
import {
  crearCoordinadorDuo,
  normalizarDuoConfig,
  promptDuoInicial,
  promptDuoRevision,
} from '../../../ui/modules/ai-chat/scripts/chat/duo.js';

const sessions = [
  { id: 'gemini-1', label: 'Gemini', paneId: 'cloud:gemini-1' },
  { id: 'local-7', label: 'Lyria', isLocal: true, chatId: 7 },
  { id: 'deepseek-1', label: 'DeepSeek', paneId: 'cloud:deepseek-1' },
];

{
  const normalized = normalizarDuoConfig({ enabled: true, leftId: 'missing', rightId: 'missing' }, sessions, 'local-7');
  assert.equal(normalized.leftId, 'local-7');
  assert.equal(normalized.rightId, 'gemini-1');
  assert.equal(normalized.enabled, true);
  const withoutPeer = normalizarDuoConfig({ enabled: true }, sessions.slice(0, 1), 'gemini-1');
  assert.equal(withoutPeer.enabled, false);
}

{
  const calls = [];
  const coordinator = crearCoordinadorDuo({
    resolveSession: id => sessions.find(session => session.id === id),
    runTurn: async (session, prompt, meta) => {
      calls.push({ session, prompt, meta });
      return { text: session.id === 'gemini-1' ? 'respuesta de Gemini' : 'síntesis de Lyria' };
    },
  });
  const result = await coordinator.send('Diseña una API', {
    leftId: 'gemini-1', rightId: 'local-7', route: 'both', first: 'left',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls.map(call => call.session.id), ['gemini-1', 'local-7']);
  assert.match(calls[0].prompt, /panel IZQUIERDA/);
  assert.match(calls[0].prompt, /Diseña una API/);
  assert.match(calls[1].prompt, /panel DERECHA/);
  assert.match(calls[1].prompt, /respuesta de Gemini/);
  assert.equal(calls[0].session.paneId, 'cloud:gemini-1');
  assert.equal(calls[1].session.chatId, 7);
}

{
  const calls = [];
  const coordinator = crearCoordinadorDuo({
    resolveSession: id => sessions.find(session => session.id === id),
    runTurn: async (session, prompt, meta) => { calls.push({ session, prompt, meta }); return { text: 'ok' }; },
  });
  await coordinator.send('Consulta puntual', {
    leftId: 'gemini-1', rightId: 'deepseek-1', route: 'right', first: 'left',
  });
  assert.deepEqual(calls.map(call => call.session.id), ['deepseek-1']);
  assert.equal(calls[0].meta.side, 'right');
}

assert.match(promptDuoInicial({ prompt: 'hola', side: 'right', peerLabel: 'Gemini' }), /panel DERECHA/);
assert.match(promptDuoRevision({ prompt: 'hola', side: 'left', peerLabel: 'Gemini', peerResponse: 'respuesta' }), /respuesta/);

console.log('OK — Duo coordina dos sesiones aisladas, respeta orden y soporta consulta unilateral');

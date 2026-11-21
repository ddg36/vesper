import assert from 'node:assert/strict';
import { createPiTurnState, reducePiTurn, piTurnText } from '../../../ui/modules/ai-chat/scripts/chat/pi-turn-reducer.js';

let state = createPiTurnState();
let seq = 0;
const env = event => ({ type: 'pi_event', protocolVersion: 1, seq: ++seq, event });

state = reducePiTurn(state, env({
  type: 'message_start',
  message: { role: 'assistant', id: 'start-id', content: [{ type: 'thinking', thinking: 'hola' }] },
}));
state = reducePiTurn(state, env({
  type: 'message_update',
  message: { role: 'assistant', id: 'update-id', content: [{ type: 'thinking', thinking: 'hola mundo' }] },
}));
state = reducePiTurn(state, env({
  type: 'message_end',
  message: { role: 'assistant', id: 'end-id', content: [{ type: 'thinking', thinking: 'hola mundo' }], stopReason: 'stop' },
}));
assert.equal(piTurnText(state, 'thinking'), 'hola mundo',
  'changing snapshot ids inside one PI message must replace, not append, the same content');
assert.equal(state.blocks.filter(block => block.tipo === 'thinking').length, 1);

// A second assistant message inside the same agent turn is legitimate only
// after a tool execution boundary.
state = reducePiTurn(state, env({
  type: 'tool_execution_end', toolCallId: 'tool-1', toolName: 'read',
  result: { content: [{ type: 'text', text: 'ok' }] }, isError: false,
}));
state = reducePiTurn(state, env({
  type: 'message_start',
  message: { role: 'assistant', id: 'second-message', content: [{ type: 'text', text: 'respuesta' }] },
}));
state = reducePiTurn(state, env({
  type: 'message_end',
  message: { role: 'assistant', id: 'second-end-id', content: [{ type: 'text', text: 'respuesta final' }], stopReason: 'stop' },
}));
assert.equal(piTurnText(state, 'thinking'), 'hola mundo');
assert.equal(piTurnText(state, 'text'), 'respuesta final',
  'a new assistant message after message_end must still append as a new segment');

// Transport replay: the same completed message may emit message_start again.
// Same identity must reconcile in place instead of duplicating its thinking.
state = reducePiTurn(state, env({
  type: 'message_start',
  message: { role: 'assistant', id: 'replay-start-different-id', content: [{ type: 'text', text: 'respuesta final' }] },
}));
state = reducePiTurn(state, env({
  type: 'message_end',
  message: { role: 'assistant', id: 'replay-end-different-id', content: [{ type: 'text', text: 'respuesta final' }], stopReason: 'stop' },
}));
assert.equal(piTurnText(state, 'text'), 'respuesta final',
  'replayed message_start/message_end for the same id must not duplicate content');

// RPC can replay a completed snapshot with entirely new ids. It is still the
// same assistant message when no tool boundary occurred.
let replay = createPiTurnState();
let replaySeq = 0;
const replayEnv = event => ({ type: 'pi_event', protocolVersion: 1, seq: ++replaySeq, event });
replay = reducePiTurn(replay, replayEnv({ type: 'message_start', message: { role: 'assistant', id: 'a', content: [{ type: 'thinking', thinking: 'hola' }] } }));
replay = reducePiTurn(replay, replayEnv({ type: 'message_end', message: { role: 'assistant', id: 'b', content: [{ type: 'thinking', thinking: 'hola' }] } }));
replay = reducePiTurn(replay, replayEnv({ type: 'message_start', message: { role: 'assistant', id: 'c', content: [{ type: 'thinking', thinking: 'hola' }] } }));
replay = reducePiTurn(replay, replayEnv({ type: 'message_end', message: { role: 'assistant', id: 'd', content: [{ type: 'thinking', thinking: 'hola' }] } }));
assert.equal(piTurnText(replay, 'thinking'), 'hola',
  'RPC replay with different snapshot ids must not duplicate thinking');
assert.equal(replay.blocks.filter(block => block.tipo === 'thinking').length, 1);

console.log('PI_TURN_NO_DUPLICATE_OK');

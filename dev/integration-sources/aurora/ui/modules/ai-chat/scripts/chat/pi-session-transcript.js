import { createPiTurnState, reducePiTurn, piTurnText, piCacheNoticeBlock } from './pi-turn-reducer.js';

// Presenta la rama completa, también los turnos anteriores a /compact.
// get_messages representa contexto del LLM, no todo el historial visible.
export function piSessionTranscript(snapshot) {
  const event = data => ({ type: 'pi_event', protocolVersion: 1, event: data });
  const byId = new Map((snapshot.entries || []).map(entry => [entry.id, entry]));
  const branch = [], visited = new Set();
  let id = snapshot.leafId;
  while (id && byId.has(id) && !visited.has(id)) {
    visited.add(id);
    const entry = byId.get(id);
    branch.unshift(entry);
    id = entry.parentId;
  }
  const rows = [];
  const notices = new Map((snapshot.cacheNotices || []).map(notice => [notice.entryId, notice]));
  let userEntryId = null, assistant = null, state = null;
  const publish = () => {
    if (!assistant || !state) return;
    assistant.content = piTurnText(state) || piTurnText(state, 'thinking');
    assistant._piTurn.blocks = state.blocks;
  };
  for (const entry of branch) {
    const message = entry.message;
    if (entry.type === 'compaction' || entry.type === 'branch_summary') {
      const notice = piCacheNoticeBlock(notices.get(entry.id));
      rows.push({ _uiId: `pi:${entry.id}`, role: entry.type, content: entry.summary || '',
        tokensBefore: entry.tokensBefore, _piEntryId: entry.id, ts: Date.parse(entry.timestamp),
        _piNotices: notice ? [notice] : [] });
      continue;
    }
    if (entry.type !== 'message' || !message) continue;
    const blocks = Array.isArray(message.content) ? message.content : [];
    const content = typeof message.content === 'string' ? message.content
      : blocks.filter(b => b.type === 'text').map(b => b.text).join('\n');
    if (message.role === 'user') {
      userEntryId = entry.id;
      assistant = state = null;
      rows.push({ _uiId: `pi:${entry.id}`, _piEntryId: entry.id, role: 'user', content,
        ts: message.timestamp, _imagenes: blocks.filter(b => b.type === 'image')
          .map(b => `data:${b.mimeType};base64,${b.data}`) });
    } else if (message.role === 'assistant') {
      state = reducePiTurn(createPiTurnState(), event({ type: 'message_end', message }));
      const notice = piCacheNoticeBlock(notices.get(entry.id));
      if (notice) state = { ...state, blocks: [...state.blocks, notice] };
      assistant = { _uiId: `pi:${entry.id}`, _piEntryId: entry.id, role: 'assistant', content,
        ts: message.timestamp, _piTurn: { protocolVersion: 1, runtime: 'pi-rpc',
          turnId: entry.id, userEntryId, sessionId: snapshot.sessionId,
          sessionPath: snapshot.sessionPath, blocks: [] } };
      rows.push(assistant);
      publish();
    } else if (message.role === 'toolResult' && state) {
      state = reducePiTurn(state, event({ type: 'tool_execution_end', toolCallId: message.toolCallId,
        toolName: message.toolName, result: message, isError: message.isError }));
      publish();
    } else if (message.role === 'bashExecution') {
      // Rol `terminal` propio: un bashExecution NO es una respuesta del
      // asistente ni una pregunta del usuario. Se pinta como bloque de
      // consola (ícono terminal, comando + salida) y queda separado de la
      // conversación LLM aunque viva en el mismo hilo.
      const comando = String(message.command || '');
      const esSilencioso = comando.startsWith('!!');
      rows.push({ _uiId: `pi:${entry.id}`, _piEntryId: entry.id, role: 'terminal',
        content: message.output || '', ts: message.timestamp,
        _terminal: { command: comando, output: message.output || '',
          exitCode: message.exitCode, cancelled: !!message.cancelled,
          truncated: !!message.truncated, excludeFromContext: esSilencioso,
          fullOutputPath: message.fullOutputPath || null,
          isError: message.exitCode !== 0 },
        _piTurn: { runtime: 'pi-rpc', blocks: [{ tipo: 'tool', name: 'bash',
          id: entry.id, arguments: { command: comando },
          argsFull: JSON.stringify({ command: comando }), output: message.output || '',
          status: message.exitCode === 0 ? 'success' : 'error', isError: message.exitCode !== 0 }] } });
    } else if (message.role === 'custom' && message.display) {
      rows.push({ _uiId: `pi:${entry.id}`, role: 'assistant', content, ts: message.timestamp });
    }
  }
  return rows;
}

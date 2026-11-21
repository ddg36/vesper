
export function createPiTurnState() {
  return {
    protocolVersion: 1,
    messageKey: null,
    activeMessageKey: null,
    activeOffset: 0,
    activeEnded: false,
    // Within one user turn Pi only opens another assistant message after a
    // tool result. Snapshot ids are transport details and may change/replay.
    nextAssistantAfterTool: false,
    role: 'assistant',
    status: 'idle',
    stopReason: null,
    usage: null,
    blocks: [],
    lastSeq: 0,
  };
}

export function piResultText(result) {
  if (result == null) return '';
  if (typeof result === 'string') return result;
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter(item => item?.type === 'text')
    .map(item => item.text || '')
    .filter(Boolean)
    .join('\n');
  return text || (result.output == null ? '' : String(result.output));
}

export function piTurnText(state, tipo = 'text') {
  return (state?.blocks || [])
    .filter(block => block.tipo === tipo)
    .map(block => block.contenido || '')
    .join('');
}

const shortTokens = value => {
  const number = Number(value || 0);
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1)}M`;
  if (number >= 1_000) return `${(number / 1_000).toFixed(number >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(number));
};

export function piCacheNoticeBlock(notice) {
  if (!notice?.entryId) return null;
  const cost = Number(notice.missedCost ?? notice.cost ?? 0);
  const costText = cost >= 0.01 ? ` (~$${cost.toFixed(2)})` : '';
  if (notice.kind === 'cache-miss') {
    const prefix = notice.modelChanged
      ? 'Fallo de caché después de cambiar de modelo'
      : Number(notice.idleMs || 0) >= 300_000
        ? `Fallo de caché después de ${Math.round(Number(notice.idleMs) / 60_000)} min inactivo`
        : 'Fallo de caché';
    return {
      tipo: 'notice', id: `cache:${notice.entryId}`, tone: 'warning',
      contenido: `${prefix}: ${shortTokens(notice.missedTokens)} tokens facturados otra vez${costText}`,
    };
  }
  const label = notice.kind === 'compaction-cost' ? 'Compactación' : 'Resumen de rama';
  return {
    tipo: 'notice', id: `cache:${notice.entryId}`, tone: 'warning',
    contenido: `${label}: ${shortTokens(notice.tokens)} tokens facturados${costText}`,
  };
}

function argsView(args) {
  let full = '';
  try { full = JSON.stringify(args ?? {}, null, 2); }
  catch (_) { full = String(args ?? ''); }
  return {
    argsFull: full,
    args: full.length > 120 ? `${full.replace(/\s+/g, ' ').slice(0, 120)}…` : full,
  };
}

function messageKey(message) {
  if (!message) return null;
  return message.id || message.messageId || message.responseId ||
    (message.timestamp != null ? `pi-message:${message.timestamp}` : null);
}

function snapshotBlock(raw, index, previous) {
  if (raw?.type === 'text') {
    return { tipo: 'text', contenido: raw.text || '', contentIndex: index };
  }
  if (raw?.type === 'thinking') {
    return { tipo: 'thinking', contenido: raw.thinking || '', contentIndex: index };
  }
  if (raw?.type === 'toolCall') {
    const id = raw.id || previous?.id || `pi-tool-index:${index}`;
    const same = previous?.tipo === 'tool' && previous.id === id ? previous : {};
    return {
      ...same,
      tipo: 'tool', id, toolCallId: id,
      name: raw.name || same.name || '',
      ...argsView(raw.arguments ?? same.arguments ?? {}),
      arguments: raw.arguments ?? same.arguments ?? {},
      status: same.status || 'pending',
      contentIndex: index,
    };
  }
  return null;
}

function reconcileMessage(state, message, { startNew = false } = {}) {
  if (!message || message.role !== 'assistant' || !Array.isArray(message.content)) return state;
  const key = messageKey(message) || state.activeMessageKey;
  // El id/timestamp que Pi adjunta a snapshots parciales no es una frontera de
  // mensaje fiable: puede cambiar entre update/end. Sólo message_start después
  // de un message_end abre un segmento nuevo dentro del mismo turno agente.
  const offset = startNew ? state.blocks.length : (state.activeOffset || 0);
  const prefix = state.blocks.slice(0, offset);
  const activeBlocks = state.blocks.slice(offset);
  const byToolId = new Map(state.blocks.filter(b => b.tipo === 'tool' && b.id).map(b => [b.id, b]));
  const blocks = message.content.map((raw, index) => {
    const old = raw?.type === 'toolCall' ? byToolId.get(raw.id) : activeBlocks[index];
    return snapshotBlock(raw, offset + index, old);
  }).filter(Boolean);
  for (const old of activeBlocks) {
    if (old.tipo === 'tool' && old.id && !blocks.some(block => block.tipo === 'tool' && block.id === old.id)) {
      blocks.push(old);
    }
  }
  return {
    ...state,
    messageKey: key || state.messageKey,
    activeMessageKey: key || state.activeMessageKey,
    activeOffset: offset,
    activeEnded: false,
    role: message.role,
    stopReason: message.stopReason ?? state.stopReason,
    usage: message.usage ?? state.usage,
    blocks: [...prefix, ...blocks],
  };
}

function replaceAt(blocks, index, block) {
  const next = [...blocks];
  while (next.length < index) next.push(null);
  next[index] = block;
  return next.filter(Boolean);
}

function applyDelta(state, delta) {
  const localIndex = Number.isInteger(delta?.contentIndex) ? delta.contentIndex : state.blocks.length;
  const index = (state.activeOffset || 0) + localIndex;
  const current = state.blocks[index];
  if (delta?.type === 'text_start') {
    return { ...state, blocks: replaceAt(state.blocks, index, { tipo: 'text', contenido: '', contentIndex: index }) };
  }
  if (delta?.type === 'text_delta') {
    const block = current?.tipo === 'text' ? current : { tipo: 'text', contenido: '', contentIndex: index };
    return { ...state, blocks: replaceAt(state.blocks, index, { ...block, contenido: block.contenido + (delta.delta || '') }) };
  }
  if (delta?.type === 'text_end') {
    return { ...state, blocks: replaceAt(state.blocks, index, { tipo: 'text', contenido: delta.content || current?.contenido || '', contentIndex: index }) };
  }
  if (delta?.type === 'thinking_start') {
    return { ...state, blocks: replaceAt(state.blocks, index, { tipo: 'thinking', contenido: '', contentIndex: index }) };
  }
  if (delta?.type === 'thinking_delta') {
    const block = current?.tipo === 'thinking' ? current : { tipo: 'thinking', contenido: '', contentIndex: index };
    return { ...state, blocks: replaceAt(state.blocks, index, { ...block, contenido: block.contenido + (delta.delta || '') }) };
  }
  if (delta?.type === 'thinking_end') {
    return { ...state, blocks: replaceAt(state.blocks, index, { tipo: 'thinking', contenido: delta.content || current?.contenido || '', contentIndex: index }) };
  }
  if (delta?.type === 'toolcall_end' && delta.toolCall) {
    return { ...state, blocks: replaceAt(state.blocks, index, snapshotBlock(delta.toolCall, index, current)) };
  }
  return state;
}

function upsertTool(state, event, patch) {
  const id = event.toolCallId;
  if (!id) return state;
  let index = state.blocks.findIndex(block => block.tipo === 'tool' && block.id === id);
  const previous = index >= 0 ? state.blocks[index] : null;
  const base = {
    ...(previous || {}),
    tipo: 'tool', id, toolCallId: id,
    name: event.toolName || previous?.name || '',
    ...(event.args !== undefined ? { ...argsView(event.args), arguments: event.args } : {}),
  };
  const updated = { ...base, ...patch };
  if (index < 0) return { ...state, blocks: [...state.blocks, updated] };
  return { ...state, blocks: [...state.blocks.slice(0, index), updated, ...state.blocks.slice(index + 1)] };
}

function upsertNotice(state, id, patch) {
  const index = state.blocks.findIndex(block => block.tipo === 'notice' && block.id === id);
  const updated = {
    ...(index >= 0 ? state.blocks[index] : {}),
    tipo: 'notice', id, ...patch,
  };
  if (index < 0) return { ...state, blocks: [...state.blocks, updated] };
  return { ...state, blocks: [...state.blocks.slice(0, index), updated, ...state.blocks.slice(index + 1)] };
}

export function reducePiTurn(previous, envelope) {
  const state = previous || createPiTurnState();
  if (envelope?.type !== 'pi_event' || envelope.protocolVersion !== 1 || !envelope.event) return state;
  if (envelope.seq && envelope.seq <= state.lastSeq) return state;
  const event = envelope.event;
  let next = { ...state, lastSeq: envelope.seq || state.lastSeq };

  if (event.type === 'agent_start') return { ...next, status: 'working' };
  if (event.type === 'agent_end') return { ...next, status: event.willRetry ? 'retrying' : 'completed' };
  if (event.type === 'auto_retry_start') {
    const attempt = event.attempt || 0;
    const maximum = event.maxAttempts || '?';
    const reason = String(event.errorMessage || '').trim();
    return upsertNotice(next, `retry:${attempt}`, {
      tone: 'warning',
      contenido: `Reintentando (${attempt}/${maximum})${reason ? `: ${reason}` : ''}`,
    });
  }
  if (event.type === 'auto_retry_end') {
    const attempt = event.attempt || 0;
    const failed = event.success === false;
    const error = String(event.finalError || '').trim();
    return upsertNotice(next, `retry:${attempt}`, {
      tone: failed ? 'error' : 'success',
      contenido: failed
        ? `Reintento fallido tras ${attempt} intentos${error ? `: ${error}` : ''}`
        : `Conexión recuperada en el intento ${attempt}`,
    });
  }
  if (event.type === 'message_start') {
    // Pi snapshot ids are not message boundaries: they can differ between
    // start/update/end and again after an RPC replay. Within one sendToAIChat
    // turn, the only authoritative reason to append another assistant segment
    // is that a tool execution finished between both messages. Otherwise a
    // new message_start reconciles/replaces the just-ended snapshot in place.
    const startNew = event.message?.role === 'assistant'
      && next.activeEnded === true
      && next.nextAssistantAfterTool === true;
    next = reconcileMessage(next, event.message, { startNew });
    return event.message?.role === 'assistant'
      ? { ...next, status: 'streaming', activeEnded: false, nextAssistantAfterTool: false }
      : next;
  }
  if (event.type === 'message_update') {
    if (event.message) return { ...reconcileMessage(next, event.message), status: 'streaming' };
    return { ...applyDelta(next, event.assistantMessageEvent || {}), status: 'streaming' };
  }
  if (event.type === 'message_end') {
    next = reconcileMessage(next, event.message);
    return {
      ...next,
      activeEnded: event.message?.role === 'assistant' ? true : next.activeEnded,
      status: event.message?.stopReason === 'error' ? 'error' : 'message_complete',
    };
  }
  if (event.type === 'tool_execution_start') {
    return upsertTool(next, event, { status: 'running', partialResult: null });
  }
  if (event.type === 'tool_execution_update') {
    return upsertTool(next, event, {
      status: 'running', partialResult: event.partialResult,
      output: piResultText(event.partialResult),
    });
  }
  if (event.type === 'tool_execution_end') {
    const withTool = upsertTool(next, event, {
      status: event.isError ? 'error' : 'success',
      result: event.result,
      resultContent: event.result?.content || [],
      details: event.result?.details,
      output: piResultText(event.result),
      isError: Boolean(event.isError),
    });
    return { ...withTool, nextAssistantAfterTool: true };
  }
  return next;
}

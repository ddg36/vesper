
export const DUO_ROUTES = Object.freeze({ BOTH: 'both', LEFT: 'left', RIGHT: 'right' });

export function normalizarDuoConfig(value = {}, sessions = [], activeId = null) {
  const ids = sessions.map(session => String(session.id));
  const valid = id => ids.includes(String(id));
  let leftId = valid(value.leftId) ? String(value.leftId) : (valid(activeId) ? String(activeId) : ids[0] || null);
  let rightId = valid(value.rightId) && String(value.rightId) !== leftId
    ? String(value.rightId)
    : ids.find(id => id !== leftId) || null;
  if (!leftId && rightId) [leftId, rightId] = [rightId, null];
  return {
    enabled: !!value.enabled && !!leftId && !!rightId,
    leftId, rightId,
    route: Object.values(DUO_ROUTES).includes(value.route) ? value.route : DUO_ROUTES.BOTH,
    first: value.first === 'right' ? 'right' : 'left',
  };
}

export function promptDuoInicial({ prompt, side, peerLabel }) {
  const lado = side === 'right' ? 'DERECHA' : 'IZQUIERDA';
  return `[Aurora Duo · panel ${lado}]\nTrabajas con ${peerLabel || 'otra IA'} en la misma solicitud. `
    + `Responde con una contribucion util y completa; tu respuesta se entregara a tu companero si el turno es conjunto.\n\n`
    + `Solicitud original:\n${String(prompt || '').trim()}`;
}

export function promptDuoRevision({ prompt, side, peerLabel, peerResponse }) {
  const lado = side === 'right' ? 'DERECHA' : 'IZQUIERDA';
  return `[Aurora Duo · panel ${lado}]\nEres el segundo participante. ${peerLabel || 'Tu companero'} ya trabajo `
    + `sobre la solicitud. Revisa, corrige, complementa o integra su aporte y entrega la mejor respuesta posible.\n\n`
    + `Solicitud original:\n${String(prompt || '').trim()}\n\nRespuesta del companero:\n${String(peerResponse || '').trim()}`;
}

export function crearCoordinadorDuo({ resolveSession, runTurn, onState } = {}) {
  let cancelled = false;
  let running = false;
  let activeSide = null;
  const emit = state => onState?.({ ts: Date.now(), ...state });

  async function send(prompt, config) {
    if (running) throw new Error('Duo ya esta trabajando.');
    const text = String(prompt || '').trim();
    if (!text) throw new Error('Escribe un mensaje para Duo.');
    const left = resolveSession?.(config.leftId);
    const right = resolveSession?.(config.rightId);
    if (!left || !right || String(left.id) === String(right.id)) throw new Error('Duo necesita dos sesiones distintas.');

    cancelled = false;
    running = true;
    const bySide = { left, right };
    const route = Object.values(DUO_ROUTES).includes(config.route) ? config.route : DUO_ROUTES.BOTH;
    const order = route === DUO_ROUTES.BOTH ? (config.first === 'right' ? ['right', 'left'] : ['left', 'right']) : [route];
    const results = [];
    emit({ phase: 'running', activeSide: order[0], route, results });
    try {
      for (let index = 0; index < order.length; index += 1) {
        if (cancelled) throw new DOMException('Duo cancelado', 'AbortError');
        const side = order[index];
        const peerSide = side === 'left' ? 'right' : 'left';
        const session = bySide[side];
        const peer = bySide[peerSide];
        activeSide = side;
        const message = index === 0
          ? promptDuoInicial({ prompt: text, side, peerLabel: peer.label })
          : promptDuoRevision({ prompt: text, side, peerLabel: results[0]?.label || peer.label, peerResponse: results[0]?.text || '' });
        emit({ phase: 'turn', activeSide: side, index, route, results: [...results] });
        const result = await runTurn(session, message, { side, peerSide, route, index, originalPrompt: text });
        const answer = String(result?.text || '').trim();
        if (!answer) throw new Error(`${session.label || 'La sesion'} no devolvio texto.`);
        results.push({ side, sessionId: session.id, label: session.label, text: answer, meta: result });
        emit({ phase: 'turn-complete', activeSide: side, index, route, results: [...results] });
      }
      emit({ phase: 'complete', activeSide: null, route, results: [...results] });
      return { ok: true, route, results };
    } catch (error) {
      const aborted = cancelled || error?.name === 'AbortError';
      emit({ phase: aborted ? 'cancelled' : 'error', activeSide, route, results: [...results], error: error?.message || String(error) });
      if (!aborted) throw error;
      return { ok: false, cancelled: true, route, results };
    } finally {
      running = false;
      activeSide = null;
    }
  }
  return { send, cancel: () => { cancelled = true; }, status: () => ({ running, cancelled, activeSide }) };
}

export const AGENT_PHASES = Object.freeze([
  Object.freeze({ id: 'objective', label: 'Objective' }),
  Object.freeze({ id: 'planning', label: 'Planning' }),
  Object.freeze({ id: 'execution', label: 'Execution' }),
  Object.freeze({ id: 'verification', label: 'Verification' }),
  Object.freeze({ id: 'result', label: 'Result' }),
]);

export const AGENT_KINDS = Object.freeze([
  Object.freeze({ id: 'code', label: 'Código', icon: 'code', privacy: 'local' }),
  Object.freeze({ id: 'web', label: 'Web', icon: 'globe', privacy: 'external' }),
  Object.freeze({ id: 'research', label: 'Research', icon: 'search', privacy: 'mixed' }),
  Object.freeze({ id: 'files', label: 'Files', icon: 'folder', privacy: 'local' }),
]);

const KIND_RULES = Object.freeze({
  code: [
    'Trabaja como agente de código. Inspecciona primero el proyecto antes de editar.',
    'Usa las tools PI mínimas necesarias (read/grep/find/bash/edit/write) y ejecuta pruebas verificables al terminar.',
    'No inventes resultados de comandos ni afirmes que algo pasó si no lo verificaste.',
  ],
  web: [
    'Trabaja como agente web. Usa búsqueda/fetch para investigación y browser_task sólo cuando haga falta interacción real con una página.',
    'Distingue claramente evidencia observada de inferencias.',
    'No publiques, compres, borres, envíes ni aceptes acciones irreversibles sin la confirmación humana que solicite Aurora.',
  ],
  research: [
    'Trabaja como agente de investigación. Reúne evidencia suficiente, contrasta fuentes y entrega una conclusión trazable.',
    'Prefiere lectura y búsqueda antes que acciones con efectos externos.',
    'Si necesitas modificar archivos o usar una acción sensible, explica por qué y respeta cualquier confirmación solicitada.',
  ],
  files: [
    'Trabaja como agente de archivos dentro del workspace permitido. Inspecciona antes de escribir y evita cambios amplios innecesarios.',
    'Conserva la estructura existente y verifica cada escritura o edición relevante.',
    'Nunca salgas del workspace autorizado ni evites controles de permisos.',
  ],
});

export function normalizeAgentKind(value) {
  const id = String(value || '').trim().toLowerCase();
  return AGENT_KINDS.some(item => item.id === id) ? id : 'code';
}

export function buildAgentSystemPrompt(kind = 'code') {
  const normalized = normalizeAgentKind(kind);
  const rules = KIND_RULES[normalized] || KIND_RULES.code;
  return [
    'Eres Aurora Agent dentro del Home Control Center.',
    'Tu trabajo es conseguir el objetivo del usuario de principio a fin con el menor número razonable de acciones.',
    'Flujo obligatorio: entender objetivo → plan breve → ejecutar → verificar → entregar resultado.',
    'No conviertas la interfaz en un log: mantén tus explicaciones útiles y concisas.',
    'Cuando una tool pida aprobación humana, espera la decisión; nunca intentes saltarte esa confirmación.',
    ...rules,
  ].join('\n');
}

export function phaseIndex(phase) {
  const value = String(phase || 'objective');
  const index = AGENT_PHASES.findIndex(item => item.id === value);
  return index < 0 ? 0 : index;
}

export function agentPhaseForEvent(event = {}, current = 'planning') {
  switch (String(event?.type || '')) {
    case 'agent_start': return 'planning';
    case 'tool_execution_start':
    case 'tool_execution_update':
    case 'tool_execution_end':
    case 'auto_retry_start':
    case 'auto_retry_end': return 'execution';
    case 'message_end': return event?.message?.stopReason === 'error' ? 'error' : 'verification';
    case 'agent_end': return event?.willRetry ? 'execution' : 'verification';
    default: return current;
  }
}

export function summarizeAgentEvent(event = {}) {
  const type = String(event?.type || '');
  if (type === 'agent_start') return { kind: 'planning', text: 'Preparando el plan de ejecución' };
  if (type === 'tool_execution_start') {
    return { kind: 'tool', text: `Ejecutando ${String(event.toolName || 'tool')}`, tool: String(event.toolName || '') };
  }
  if (type === 'tool_execution_end') {
    return {
      kind: event.isError ? 'error' : 'tool',
      text: `${String(event.toolName || 'tool')} ${event.isError ? 'falló' : 'completada'}`,
      tool: String(event.toolName || ''),
    };
  }
  if (type === 'auto_retry_start') return { kind: 'warning', text: `Reintentando ejecución (${event.attempt || '?'}/${event.maxAttempts || '?'})` };
  if (type === 'message_end') return { kind: 'verification', text: 'Verificando el resultado' };
  if (type === 'agent_end' && !event.willRetry) return { kind: 'verification', text: 'Ejecución terminada; preparando resultado' };
  return null;
}

export function collectAgentArtifacts(turnState = {}) {
  const artifacts = [];
  const seen = new Set();
  for (const block of turnState?.blocks || []) {
    if (block?.tipo !== 'tool' || block?.status !== 'success') continue;
    const name = String(block.name || '').toLowerCase();
    if (!/(write|edit|patch|mkdir|save|artifact|forge)/.test(name)) continue;
    const args = block.arguments && typeof block.arguments === 'object' ? block.arguments : {};
    const value = String(args.path || args.file || args.filepath || args.destination || '').trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    artifacts.push({ path: value, tool: block.name || 'tool' });
  }
  return artifacts.slice(-24);
}

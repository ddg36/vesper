function compact(text, max = 72) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function agentActivity({ instances = [] }) {
  return instances
    .filter(item => item.moduleId === 'agent')
    .filter(item => item.state?.runtimeActive === true || item.state?.requiresAttention === true || ['attention', 'error'].includes(item.state?.runtimeState))
    .map(item => {
      const state = item.state || {};
      const attention = state.requiresAttention === true || state.runtimeState === 'attention';
      const error = state.runtimeState === 'error';
      return {
        id: `agent:${item.id}`,
        instanceId: item.id,
        title: compact(state.objective) || 'Agent en curso',
        detail: attention ? 'Requiere tu decisión' : error ? 'Necesita atención' : `Agent · ${state.phase || state.runtimeState || 'ejecutando'}`,
        tone: attention ? 'attention' : error ? 'error' : 'working',
        priority: attention ? 120 : error ? 110 : 100,
        updatedAt: item.updatedAt,
      };
    });
}

function agentResume({ instances = [] }) {
  return instances
    .filter(item => item.moduleId === 'agent' && String(item.state?.objective || '').trim())
    .map(item => ({
      id: `resume-agent:${item.id}`,
      instanceId: item.id,
      title: compact(item.state.objective) || 'Agent',
      detail: item.state?.runtimeActive ? 'Agent trabajando' : item.state?.runtimeState === 'result' ? 'Resultado disponible' : 'Continuar Agent',
      status: item.state?.runtimeState || item.state?.phase || item.status,
      updatedAt: item.lastFocusedAt || item.updatedAt,
    }));
}

function chatResume({ instances = [] }) {
  return instances
    .filter(item => item.moduleId === 'ai-chat' && item.state?.chatId != null)
    .map(item => ({
      id: `resume-chat:${item.id}`,
      instanceId: item.id,
      title: compact(item.state?.chatTitle || 'AI Chat'),
      detail: 'Continuar conversación',
      status: item.status,
      updatedAt: item.lastFocusedAt || item.updatedAt,
    }));
}

function launchpadActivity({ personal = {} }) {
  return (personal.launchers || [])
    .filter(item => item?.running === true)
    .map(item => ({
      id: `launcher:${item.id}`,
      title: compact(item.name || item.id),
      detail: item.url ? `Servicio activo · ${item.url}` : 'Proceso local activo',
      tone: 'working',
      priority: 70,
      updatedAt: Number(item.updatedAt || item.startedAt) || Date.now(),
      metadata: { launcherId: item.id },
    }));
}

export const CORE_HOME_MODULES = Object.freeze([
  Object.freeze({
    id: 'search', title: 'Search', icon: 'search', order: 10, keepAlive: true,
    metadata: { detail: 'Buscar, abrir y ejecutar comandos' },
    capabilities: { openInTab: true, multipleInstances: false, draggable: true, provides: ['commands', 'search-results'] },
    load: () => import('./modules/search-module.js?v=v10-favorites'),
  }),
  Object.freeze({
    id: 'reminders', title: 'Reminders', icon: 'bell', order: 20, keepAlive: true,
    metadata: { detail: 'Recordatorios y próximos pendientes' },
    capabilities: { openInTab: true, multipleInstances: false, draggable: true, acceptsDrop: ['text', 'url'], provides: ['reminders'] },
    load: () => import('./modules/reminders-module.js'),
  }),
  Object.freeze({
    id: 'launchpad', title: 'Launchpad', icon: 'terminal', order: 30, keepAlive: true,
    metadata: { detail: 'Aplicaciones, scripts y procesos locales' },
    capabilities: { openInTab: true, multipleInstances: false, draggable: true, acceptsDrop: ['file', 'url'], provides: ['launch-actions'] },
    activity: launchpadActivity,
    load: () => import('./modules/launchpad-module.js'),
  }),
  Object.freeze({
    id: 'capture', title: 'Captura', icon: 'camera', order: 35, keepAlive: true, mountPolicy: 'shared',
    metadata: { detail: 'Página activa, transcript, screenshot e historial' },
    capabilities: { openInTab: true, multipleInstances: false, draggable: true, provides: ['capture', 'context'] },
    load: () => import('./modules/capture-module.js'),
  }),
  Object.freeze({
    id: 'ai-chat', title: 'AI Chat', icon: 'bot', order: 40, keepAlive: true, mountPolicy: 'shared', cachePriority: 80, maxInstances: 9,
    metadata: { detail: 'Conversación local y cloud', topLevelTab: 'aiChat' },
    capabilities: { openInTab: true, multipleInstances: true, backgroundable: true, draggable: true, acceptsDrop: ['file', 'text', 'url'], provides: ['chat', 'commands'] },
    resume: chatResume,
    load: () => import('./modules/ai-chat-module.js'),
  }),
  Object.freeze({
    id: 'agent', title: 'Agent', icon: 'brain', order: 50, keepAlive: false, keepAliveWhen: instance => instance?.state?.runtimeActive === true, cachePriority: 100, maxInstances: 8,
    metadata: { detail: 'Objetivos, ejecución y verificación', topLevelTab: 'aurora' },
    capabilities: { openInTab: true, multipleInstances: true, backgroundable: true, draggable: true, acceptsDrop: ['file', 'text', 'url'], provides: ['agent-run', 'artifacts'] },
    activity: agentActivity,
    resume: agentResume,
    load: () => import('./modules/agent-module.js'),
  }),
]);

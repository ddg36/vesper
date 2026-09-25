(() => {
  'use strict';
  const relay = globalThis.__vesperRelayV2 ||= {};
  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime ? 'vesperRelayContractIsolated' : 'vesperRelayContractMain'] = 'loaded';
  const providers = relay.providers ||= [];

  const REQUIRED_OBSERVE = [
    'getInput', 'getLatestAssistant', 'readAssistant', 'getUserTurnCount',
    'isGenerating', 'getConversationKey',
    'getAssistantTurns', 'getTurnId',
  ];
  const REQUIRED_ACT = ['insertText', 'submit'];

  function validateProviderAdapter(adapter) {
    const missing = [];
    if (!adapter || typeof adapter !== 'object') throw new Error('Provider Adapter ausente.');
    if (!adapter.id || typeof adapter.id !== 'string') missing.push('id');
    if (!Number.isInteger(adapter.version) || adapter.version < 1) missing.push('version');
    if (typeof adapter.matches !== 'function') missing.push('matches');
    if (!adapter.capabilities || typeof adapter.capabilities !== 'object') missing.push('capabilities');
    // Durante la migración hay relays inyectados en pestañas vivas y mocks
    // antiguos. codeBlock es opcional para no impedir que el relay arranque;
    // cuando existe, su forma sí se valida estrictamente.
    if (adapter.codeBlock !== undefined && adapter.codeBlock !== null) {
      if (typeof adapter.codeBlock !== 'object') {
        missing.push('codeBlock');
      } else {
      const readers = Array.isArray(adapter.codeBlock.readers) ? adapter.codeBlock.readers : [];
      if (!readers.length) missing.push('codeBlock.readers');
      for (const reader of readers) {
        const kind = String(reader?.kind || '').trim().toLowerCase();
        if (!['selector', 'monaco', 'codemirror'].includes(kind)) {
          missing.push(`codeBlock.reader:${kind || 'missing-kind'}`);
          continue;
        }
        if (kind === 'selector' && !String(reader?.selector || '').trim()) {
          missing.push('codeBlock.reader.selector');
        }
      }
      }
    }
    for (const name of REQUIRED_OBSERVE) {
      if (typeof adapter.observe?.[name] !== 'function') missing.push(`observe.${name}`);
    }
    for (const name of REQUIRED_ACT) {
      if (typeof adapter.act?.[name] !== 'function') missing.push(`act.${name}`);
    }
    const caps = adapter.capabilities || {};
    if ((caps.images || caps.files) && typeof adapter.act?.attachFiles !== 'function') missing.push('act.attachFiles');
    if (caps.newChat && typeof adapter.act?.startNewConversation !== 'function') missing.push('act.startNewConversation');
    if (missing.length) throw new Error(`Adaptador ${adapter.id || 'desconocido'} incompleto: ${missing.join(', ')}`);
    return adapter;
  }

  function registerProvider(adapter) {
    validateProviderAdapter(adapter);
    const index = providers.findIndex(item => item.id === adapter.id);
    if (index >= 0) providers[index] = adapter;
    else providers.push(adapter);
    return adapter;
  }

  function findProvider(locationLike = globalThis.location) {
    return providers.find(candidate => {
      try { return candidate.matches(locationLike); } catch (_) { return false; }
    }) || null;
  }

  relay.validateProviderAdapter = validateProviderAdapter;
  relay.registerProvider = registerProvider;
  relay.findProvider = findProvider;
})();

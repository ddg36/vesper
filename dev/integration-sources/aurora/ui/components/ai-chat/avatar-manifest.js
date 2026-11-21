export const DEFAULT_ASSISTANT_AVATAR = Object.freeze({
  id: 'assistant',
  name: 'Asistente',
  icon: 'spark',
  kind: 'assistant',
  fallback: null,
  states: Object.freeze({
    offline: null,
    ready: null,
    listening: null,
    thinking: null,
    working: null,
    speaking: null,
    'tool-use': null,
    waiting: null,
    interrupted: null,
    error: null,
    complete: null,
    compacting: null,
  }),
  moods: Object.freeze({
    neutral: null,
    happy: null,
    annoyed: null,
    sad: null,
    curious: null,
    surprised: null,
    focused: null,
  }),
  variants: Object.freeze({}),
});

export function createAssistantAvatarManifest(identity = {}) {
  const name = String(identity.name || DEFAULT_ASSISTANT_AVATAR.name).trim()
    || DEFAULT_ASSISTANT_AVATAR.name;
  const avatar = typeof identity.avatar === 'string' ? identity.avatar : null;
  return Object.freeze({
    ...DEFAULT_ASSISTANT_AVATAR,
    name,
    fallback: avatar,
  });
}

export function createCloudAvatarManifest({ id = 'cloud', name = 'Cloud', icon = 'cloud' } = {}) {
  return Object.freeze({
    id,
    name,
    icon,
    kind: 'provider',
    fallback: null,
    states: Object.freeze({
      offline: null,
      ready: null,
      listening: null,
      thinking: null,
      working: null,
      speaking: null,
      'tool-use': null,
      waiting: null,
      interrupted: null,
      error: null,
      complete: null,
      compacting: null,
    }),
    moods: Object.freeze({ neutral: null, focused: null, curious: null }),
    variants: Object.freeze({}),
  });
}

export const AVATAR_STATE_LABELS = Object.freeze({
  offline: 'Sin conexión',
  ready: 'Disponible',
  listening: 'Escuchando',
  thinking: 'Pensando',
  working: 'Trabajando',
  speaking: 'Hablando',
  'tool-use': 'Usando herramienta',
  waiting: 'Esperando',
  interrupted: 'Interrumpida',
  error: 'Atención requerida',
  complete: 'Terminado',
  compacting: 'Conservando memoria',
});

export function avatarAsset(manifest = DEFAULT_ASSISTANT_AVATAR, state = 'ready', mood = 'neutral') {
  return manifest.variants?.[`${state}:${mood}`]
    || manifest.moods?.[mood]
    || manifest.states?.[state]
    || manifest.states?.ready
    || manifest.fallback
    || null;
}

export function avatarStateLabel(state = 'ready') {
  return AVATAR_STATE_LABELS[state] || state;
}

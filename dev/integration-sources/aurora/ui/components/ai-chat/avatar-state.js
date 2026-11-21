import { signal } from '../../store.js';

export const ASSISTANT_MOODS = Object.freeze([
  'neutral',
  'happy',
  'annoyed',
  'sad',
  'curious',
  'surprised',
  'focused',
]);

export const assistantMood = signal('neutral');

let moodResetTimer = null;

export function setAssistantMood(mood = 'neutral', { resetAfter = 0 } = {}) {
  const nextMood = ASSISTANT_MOODS.includes(mood) ? mood : 'neutral';
  assistantMood.value = nextMood;
  clearTimeout(moodResetTimer);
  moodResetTimer = resetAfter > 0 && nextMood !== 'neutral'
    ? setTimeout(() => { assistantMood.value = 'neutral'; }, resetAfter)
    : null;
  return nextMood;
}

globalThis.addEventListener?.('assistant:avatar-mood', event => {
  const detail = event.detail;
  if (typeof detail === 'string') setAssistantMood(detail);
  else setAssistantMood(detail?.mood, { resetAfter: detail?.resetAfter });
});

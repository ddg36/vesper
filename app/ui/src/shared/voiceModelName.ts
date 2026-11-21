/** Label only the model identifier confirmed by the local voice backend. */
export function voiceModelName(raw: string | null | undefined): string {
  if (!raw) return 'Moonshine';
  const match = /^moonshine-v2-(tiny|small|medium)-streaming-(es|en)$/.exec(raw);
  if (!match) return raw;
  const size = match[1][0].toUpperCase() + match[1].slice(1);
  return `Moonshine ${size} (${match[2].toUpperCase()})`;
}

/** Label the selected profile until the backend confirms the actual model. */
export function selectedVoiceModelName(locale: string, profile: 'accurate' | 'fast'): string {
  const language = locale.toLowerCase().startsWith('en') ? 'EN' : 'ES';
  const size = profile === 'fast' ? 'Tiny' : language === 'ES' ? 'Small' : 'Medium';
  return `Moonshine ${size} (${language})`;
}

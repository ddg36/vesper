import { useState } from 'preact/hooks';
import { paint, useThemes, type Appearance, type Theme } from '/ui/src/appearance.ts';
import { AppearanceView } from '/ui/src/modules/settings/view/appearance/Appearance.tsx';

// Paints the whole page like the app does, but never saves to the person's
// appearance. The catalog comes from the API when logged in here, else a
// few samples.
const SAMPLES: Theme[] = [
  { id: 'vesper', name: 'Vesper', category: 'gothic', tokens: { accent: '#c2182a' }, animated: false, custom: false },
  { id: 'violet', name: 'Violet', category: 'gothic', tokens: { accent: '#8b5cf6' }, animated: false, custom: false },
  { id: 'jade', name: 'Jade', category: 'precious', tokens: { accent: '#3fb489' }, animated: false, custom: false },
  { id: 'gold', name: 'Gold', category: 'precious', tokens: { accent: '#d4af37' }, animated: false, custom: false },
];

/** What the page shows now (the gallery's own toggles may have changed it). */
function current(themes: Theme[]): Appearance {
  const root = document.documentElement;
  const accent = root.style.getPropertyValue('--vesper-accent') || '#c2182a';
  const theme = themes.find(t => t.tokens.accent === accent) ?? themes[0];
  return {
    theme_id: theme.id,
    mode: root.dataset.themeMode === 'light' ? 'light' : 'dark',
    background: root.dataset.background ?? 'none',
    skin: root.dataset.skin ?? 'default',
    tokens: { accent },
  };
}

export function Demo() {
  const loaded = useThemes();
  const themes = loaded.length ? loaded : SAMPLES;
  const [, redraw] = useState(0);
  const state = current(themes);
  return (
    <AppearanceView appearance={state} themes={themes} onChange={change => {
      const next = { ...state, ...change };
      next.tokens = themes.find(t => t.id === next.theme_id)?.tokens ?? state.tokens;
      paint(next);
      redraw(n => n + 1);
    }} />
  );
}

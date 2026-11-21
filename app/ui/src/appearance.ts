// The person's appearance, painted on <html> for every module: the theme's
// accent (the other shades derive from it in tokens.css), day/night and the
// skin, and the background scene behind the page. Any device's change arrives as `appearance_changed`.
import { useEffect, useState } from 'preact/hooks';
import { api } from './api';
import { onEvent } from './events';
import { h } from 'preact';
import { applySkin } from '/ui/components/complex/skins/skins.ts';
import { Backdrop } from '/ui/components/complex/backgrounds/Backdrop.tsx';

export interface Appearance { theme_id: string; mode: 'dark' | 'light'; background: string; skin: string; tokens: { accent: string } }
export interface Theme { id: string; name: string; category: string; tokens: { accent: string }; animated: boolean; custom: boolean }
export type AppearanceChange = Partial<Pick<Appearance, 'theme_id' | 'mode' | 'background' | 'skin'>>;

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ');

export function paint(appearance: Appearance) {
  const root = document.documentElement;
  root.dataset.themeMode = appearance.mode;
  root.dataset.background = appearance.background;
  root.style.setProperty('--vesper-accent', appearance.tokens.accent);
  root.style.setProperty('--vesper-accent-rgb', rgb(appearance.tokens.accent));
  applySkin(appearance.skin);
}

/** Keeps <html> painted while mounted; returns the appearance and a setter. */
export function useAppearance() {
  const [appearance, setAppearance] = useState<Appearance | null>(null);
  const show = (next: Appearance) => { paint(next); setAppearance(next); };
  const reload = () => api<Appearance>('/appearance').then(show, () => {});
  useEffect(() => {
    reload();
    return onEvent(event => {
      if (event.type === 'open' || event.type === 'appearance_changed' || event.type === 'lagged') reload();
    });
  }, []);
  return {
    appearance,
    change: (change: AppearanceChange) => api<Appearance>('/appearance', change, 'PUT').then(show),
  };
}

export function useThemes() {
  const [themes, setThemes] = useState<Theme[]>([]);
  useEffect(() => { api<Theme[]>('/appearance/themes').then(setThemes, () => {}); }, []);
  return themes;
}

/** Mounted once by the shell after login: keeps the appearance painted. */
export function AppearancePainter() {
  useAppearance();
  return h(Backdrop, {});
}

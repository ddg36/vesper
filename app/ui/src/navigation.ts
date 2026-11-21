// Where the app's tabs are: across the top, or a rail of icons at one side
// (Aurora's). Kept like every other place of this surface (place.ts: each
// window its own, a new one starts where the last one was); the appearance
// will keep it on the person's profile. The Navbar's menu changes it and
// the App draws it, so the one value is shared through listeners.
import { useEffect, useState } from 'preact/hooks';
import { recall, remember } from './place';

export interface NavPlace { place: 'top' | 'side'; side: 'right' | 'left' }

const DEFAULT: NavPlace = { place: 'top', side: 'right' };
const valid = (v: unknown) => {
  const nav = v as NavPlace | null;
  return !!nav && (nav.place === 'top' || nav.place === 'side') && (nav.side === 'right' || nav.side === 'left');
};
const listeners = new Set<(value: NavPlace) => void>();

let current = recall<NavPlace>('nav', DEFAULT, valid);

export function setNavPlace(change: Partial<NavPlace>) {
  current = { ...current, ...change };
  remember('nav', current);
  listeners.forEach(listener => listener(current));
}

export function useNavPlace(): NavPlace {
  const [value, setValue] = useState(current);
  useEffect(() => { listeners.add(setValue); return () => { listeners.delete(setValue); }; }, []);
  return value;
}

/** Each tab's icon: the rail and the command palette draw the same one. */
export const TAB_ICONS: Record<string, string> = {
  home: 'home', 'ai-chat': 'bot', scratchpad: 'note', files: 'folder', wiki: 'book', editor: 'edit', productivity: 'productivity', focus: 'crosshair',
  comfyui: 'image', pdf: 'file', toolkit: 'toolkit', music: 'music', terminal: 'terminal', 'ui-studio': 'palette',
  stats: 'chart', 'detective-tokens': 'search', settings: 'settings',
};
export const tabIcon = (tab: string) => TAB_ICONS[tab] ?? 'layers';

import './gothic/gothic.css';

/** Every interface skin. `default` is the basics as they are. */
export const SKINS = [
  { id: 'default', label: 'Default' },
  { id: 'gothic', label: 'Gothic' },
];

export function applySkin(id: string) {
  if (id === 'default') delete document.documentElement.dataset.skin;
  else document.documentElement.dataset.skin = id;
}

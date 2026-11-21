import './surfaces.css';
import './gothic/gothic.css';
import './luna/luna.css';
import './nebula/nebula.css';
import './scanlines/scanlines.css';
import './corners/corners.css';
import './pulse-rings/pulse-rings.css';
import './circuit/circuit.css';

/** Every interface skin (Aurora's HUDs). `default` is the basics as they
 *  are. A skin may restyle the basics — their look under it lives next to
 *  each basic (`card/card.gothic.css`) — and may dress the surfaces: the
 *  elements that mark themselves with `data-surface` (never a basic's inner
 *  classes):
 *    message   a chat message: `data-role` user | assistant | bash,
 *              `data-live` while it is being written, its name in
 *              `[data-part=role]`;
 *    composer  where the person writes;
 *    nav       the app's top bar.
 *  Works on <html> (the whole app) or on any element (a preview of it). */
export const SKINS = [
  { id: 'default', label: 'Default' },
  { id: 'gothic', label: 'Gothic' },
  { id: 'luna', label: 'Luna' },
  { id: 'nebula', label: 'Nebula' },
  { id: 'scanlines', label: 'Scanlines' },
  { id: 'corners', label: 'Corners' },
  { id: 'pulse-rings', label: 'Pulse rings' },
  { id: 'circuit', label: 'Circuit' },
];

export function applySkin(id: string) {
  if (id === 'default') delete document.documentElement.dataset.skin;
  else document.documentElement.dataset.skin = id;
}

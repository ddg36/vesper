const V = '?v=v10-crimson-presence';
const load = () => import(`./Interface.js${V}`);
const pick = (name) => () => load().then(m => m[name]);

export const HUD_LOADERS = {
  crimson: pick('Crimson'),
  'pulse-rings': pick('PulseRings'),
  scanlines: pick('Scanlines'),
  circuit: pick('Circuit'),
  corners: pick('Corners'),
  candles: pick('Candles'),
  runes: pick('Runes'),
  drip: pick('Drip'),
  sonar: pick('Sonar'),
  ember: pick('Ember'),
  torii: pick('Torii'),
  compass: pick('Compass'),
};

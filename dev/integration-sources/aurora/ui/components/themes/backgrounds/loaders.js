const { h } = globalThis.preact;
const V = '?v=v68-no-moon-halo';
const load = (file) => import(`${file}${V}`);

const DEFINITIONS = {
  starfield: ['Starfield.js', 'Starfield', 'RemakeStarfield', 'LightStarfield'],
  void: ['Void.js', 'Void', 'RemakeVoid', 'LightVoid'],
  clouds: ['Clouds.js', 'Clouds', 'RemakeClouds', 'LightClouds'],
  nebula: ['Nebula.js', 'Nebula', 'RemakeNebula', 'LightNebula'],
  aurora: ['Aurora.js', 'Aurora', 'RemakeAurora', 'LightAurora'],
  particles: ['Particles.js', 'Particles', 'RemakeParticles', 'LightParticles'],
  matrix: ['Matrix.js', 'Matrix', 'RemakeMatrix', 'LightMatrix'],
  grid: ['Grid.js', 'Grid', 'RemakeGrid', 'LightGrid'],
  rain: ['Rain.js', 'Rain', 'RemakeRain', 'LightRain'],
  glitch: ['Glitch.js', 'Glitch', 'RemakeGlitch', 'LightGlitch'],
  fireflies: ['Fireflies.js', 'Fireflies', 'RemakeFireflies', 'LightFireflies'],
  castle: ['Castle.js', 'Castle', 'RemakeCastle', 'LightCastle'],
  dragon: ['Dragon.js', 'Dragon', 'Dragon', 'Dragon'],
  blood: ['Blood.js', 'Blood', 'RemakeBlood', 'LightBlood'],
  ash: ['Ash.js', 'Ash', 'RemakeAsh', 'LightAsh'],
  fog: ['Fog.js', 'Fog', 'RemakeFog', 'LightFog'],
  ravens: ['Ravens.js', 'Ravens', 'RemakeRavens', 'LightRavens'],
  abyss: ['Abyss.js', 'Abyss', 'RemakeAbyss', 'LightAbyss'],
  depths: ['Depths.js', 'Depths', 'RemakeDepths', 'LightDepths'],
  hellfire: ['Hellfire.js', 'Hellfire', 'RemakeHellfire', 'LightHellfire'],
  lava: ['Lava.js', 'Lava', 'RemakeLava', 'LightLava'],
  sakura: ['Sakura.js', 'Sakura', 'RemakeSakura', 'LightSakura'],
  autumn: ['Autumn.js', 'Autumn', 'RemakeAutumn', 'LightAutumn'],
  moonlit: ['Moonlit.js', 'Moonlit', 'RemakeMoonlit', 'LightMoonlit'],
  blizzard: ['Blizzard.js', 'Blizzard', 'RemakeBlizzard', 'LightBlizzard'],
  tundra: ['Tundra.js', 'Tundra', 'RemakeTundra', 'LightTundra'],
};

const VECTOR_SCENES = Object.freeze({
  aurora: ['Aurora.js', 'Aurora', 'svg-boreal'],
  particles: ['Particles.js', 'Particles', 'svg-particles'],
  matrix: ['Matrix.js', 'Matrix', 'svg-matrix'],
  grid: ['Grid.js', 'Grid', 'svg-grid'],
  rain: ['Rain.js', 'Rain', 'svg-rain'],
  glitch: ['Glitch.js', 'Glitch', 'svg-glitch'],
  fireflies: ['Fireflies.js', 'Fireflies', 'svg-fireflies'],
  castle: ['Castle.js', 'Castle', 'svg-castle'],
  dragon: ['Dragon.js', 'Dragon', 'svg-dragon'],
  blood: ['Blood.js', 'Blood', 'svg-blood'],
});

function frame(Comp, family, luminance, sceneId) {
  if (typeof Comp !== 'function') return null;
  return function BackgroundFrame({ mode = 'dark' }) {
    return h('div', {
      class: 'aurora-scene-host',
      'data-family': family,
      'data-luminance': luminance,
      'data-scene': sceneId,
      'data-mode': mode,
      'aria-hidden': 'true',
    },
      h(Comp, { mode }),
    );
  };
}

function remake(id, exportName) {
  // Aurora's remake is a dedicated SVG composition. Keep the same public id
  // so existing theme preferences immediately receive the lighter renderer.
  if (id === 'aurora') return () => load('./Aurora.js').then(m => frame(m.Aurora, 'svg-boreal', 'mixed', id));
  return () => load('./Remake.js').then(m => frame(m[exportName], 'remake', 'mixed', id));
}
function classicNight(id, file, exportName) {
  return () => load(`./${file}`).then(m => frame(m[exportName], 'classic-night', 'dark', id));
}
function classicDay(id, exportName) {
  return () => load('./light.js').then(m => frame(m[exportName], 'classic-day', 'light', id));
}
function vectorScene(id, [file, exportName, family]) {
  return () => load(`./${file}`).then(m => frame(m[exportName], family, 'mixed', id));
}

export const BACKGROUND_LOADERS = {};
for (const [id, [file, darkExport, remakeExport, lightExport]] of Object.entries(DEFINITIONS)) {
  const vector = VECTOR_SCENES[id];
  if (vector) {
    const loadVector = vectorScene(id, vector);
    BACKGROUND_LOADERS[id] = loadVector;
    BACKGROUND_LOADERS[`${id}-remake`] = loadVector;
    BACKGROUND_LOADERS[`${id}-classic-day`] = loadVector;
  } else {
    BACKGROUND_LOADERS[id] = classicNight(id, file, darkExport);
    BACKGROUND_LOADERS[`${id}-remake`] = remake(id, remakeExport);
    BACKGROUND_LOADERS[`${id}-classic-day`] = classicDay(id, lightExport);
  }
}

BACKGROUND_LOADERS['luna-remake'] = remake('luna', 'RemakeLuna');
BACKGROUND_LOADERS['crimson-remake'] = remake('crimson', 'RemakeCrimson');

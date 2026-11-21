import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Blindaje contra los bucles que llenaron la RAM de las tabs de LLM:
//  - MutationObserver sin disconnect (observer huérfano que dispara para siempre)
//  - setInterval sin clearInterval
//  - la guerra de foco de clickKeepingFocus / la guerra de host de steering
const CS = 'extensions/aihub/content-scripts';

function walk(dir) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) out.push(...walk(p));
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}

for (const file of walk(CS)) {
  const src = fs.readFileSync(file, 'utf8');
  const rel = path.relative('extensions/aihub', file);

  if (/new MutationObserver\(/.test(src)) {
    assert.match(src, /disconnect\s*[?(]/,
      `${rel}: crea un MutationObserver pero nunca llama disconnect — se vuelve huérfano y dispara para siempre`);
  }
  if (/\bsetInterval\(/.test(src)) {
    assert.match(src, /clearInterval\s*\(/,
      `${rel}: usa setInterval sin clearInterval — sigue corriendo tras dispose/recarga de la extensión`);
  }
}

// Guardas concretas que ya nos mordieron una vez. Si alguien las borra, esto falla.
const steering = fs.readFileSync(`${CS}/vigilia/puente/steering-isolated.js`, 'utf8');
assert.match(steering, /if \(previo && previo\.isConnected && previo !== host\) return false/,
  'steering ensure(): no debe arrancarle el host a otra generación (guerra de innerHTML → RAM)');
assert.match(steering, /if \(document\.getElementById\(HOST_ID\)\) return;\s*\n\s*bootstrap\(\)/,
  'steering selfHeal: solo re-montar si NO hay ningún host (no competir con otra generación)');
assert.match(steering, /!chrome\.runtime\?\.id.*dispose\(\)/,
  'steering: watchdog que desmonta la generación huérfana tras recargar la extensión');

const utils = fs.readFileSync(`${CS}/relay/relay-utils.js`, 'utf8');
assert.match(utils, /function focoEnPanelAurora/,
  'clickKeepingFocus: solo debe armar la vigilancia de foco si el foco estaba en un panel de Aurora');
assert.match(utils, /restauraciones > 12/,
  'clickKeepingFocus: tope duro de restauraciones (corta el bucle blur↔focus con el sitio)');
assert.match(utils, /guardaFocoActiva/,
  'clickKeepingFocus: flag single-instance (no solapar varias guardias de foco)');

// El interruptor de emergencia debe estar cableado en los caminos calientes.
const circuito = fs.readFileSync(`${CS}/vigilia/circuito.js`, 'utf8');
assert.match(circuito, /globalThis\.__auroraCircuito\b/, 'circuito.js expone __auroraCircuito');
assert.match(circuito, /performance\.memory/, 'circuito.js vigila el heap como respaldo');

for (const [file, marca] of [
  ['relay/relay-core.js', /__auroraCircuito\?\.tick\(\)/],
  ['relay/relay-utils.js', /__auroraCircuito\?\.tick\(\)/],
  ['relay/provider-lifecycle.js', /__auroraCircuito\?\.tick\(\)/],
  ['vigilia/puente/steering-isolated.js', /__auroraCircuito\?\.tick\(\)/],
  ['vigilia/puente/progreso-isolated.js', /__auroraCircuito\?\.tick\(\)/],
]) {
  assert.match(fs.readFileSync(`${CS}/${file}`, 'utf8'), marca,
    `${file}: debe llamar __auroraCircuito.tick() en su camino caliente`);
}
for (const file of [
  'vigilia/puente/steering-isolated.js', 'vigilia/puente/progreso-isolated.js',
  'relay/provider-lifecycle.js', 'relay/relay-core.js',
]) {
  assert.match(fs.readFileSync(`${CS}/${file}`, 'utf8'), /__auroraCircuitoDisparado|__auroraCircuito\?\.registrar/,
    `${file}: debe respetar el circuito abierto (no re-armar) o registrar su dispose`);
}

console.log('NO_RUNAWAY_LOOPS_OK');

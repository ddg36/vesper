// El botón {} de la barra copia el prompt agéntico sin abrir el sidepanel. Son
// cuatro piezas que se hablan por mensajes: si un nombre cambia en una sola,
// el botón falla en silencio. Este test las amarra.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const leer = ruta => readFileSync(ruta, 'utf8');
const barra = leer('extensions/aihub/content-scripts/vigilia/puente/steering-isolated.js');
const background = leer('extensions/aihub/background.js');
const offscreen = leer('extensions/aihub/offscreen.js');
const puente = leer('ui/primer-bridge.js');
const paginaPuente = leer('ui/primer-bridge.html');

// 1. La barra tiene el botón y manda el mensaje; da respuesta visible en ambos casos.
assert.match(barra, /<button class="btn primer-btn"[^>]*aria-label="Copiar prompt agéntico"/);
assert.match(barra, /sendMessage\(\{ type: 'VIGILIA_COPIAR_PROMPT_AGENTICO' \}/);
assert.match(barra, /temporary\('sent', `Prompt agéntico copiado/);
assert.match(barra, /temporary\('error', result\?\.error \|\| 'No se pudo copiar el prompt agéntico'/);

// 2. El background atiende ese mensaje y delega en el offscreen con el mismo tipo.
assert.match(background, /_vigiliaTipo === 'VIGILIA_COPIAR_PROMPT_AGENTICO'/);
assert.match(background, /type: 'AURORA_OFFSCREEN_PRIMER', base: AURORA, headers: _hdrs\(\)/);

// 3. El offscreen abre la página puente de la UI y escucha la respuesta con el mismo protocolo.
assert.match(offscreen, /msg\?\.type === 'AURORA_OFFSCREEN_PRIMER'/);
assert.match(offscreen, /\$\{base\}\/ui\/primer-bridge\.html/);
for (const tipo of ['AURORA_PRIMER_REQUEST', 'AURORA_PRIMER_RESULT']) {
  assert.ok(offscreen.includes(tipo), `offscreen usa ${tipo}`);
  assert.ok(puente.includes(tipo), `el puente usa ${tipo}`);
}

// 4. El puente usa el MISMO generador que el botón {} del footer y sólo responde a extensiones.
assert.match(puente, /import \{ getCloudToolPrimer \} from '\.\/components\/shared\/cloud-tool-primer\.js'/);
assert.match(puente, /startsWith\('chrome-extension:\/\/'\)/);
assert.match(paginaPuente, /<script type="module" src="\.\/primer-bridge\.js">/);
assert.match(leer('ui/modules/footer/scripts/acciones-modulo.js'), /getCloudToolPrimer\(\{ refresh: true \}\)/,
  'el footer sigue usando el mismo generador');

console.log('VIGILIA_BOTON_PROMPT_AGENTICO_OK');

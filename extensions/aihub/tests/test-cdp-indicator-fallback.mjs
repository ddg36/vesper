import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');

// El color del marco de debug sale de indicatorColor(): si el tema no trae un
// accent hex válido, cae a un violeta visible en vez de dejar el borde sin color.
const fn = src.slice(src.indexOf('function indicatorColor'), src.indexOf('function indicatorColor') + 400);
assert.match(fn, /\/\^#\[0-9a-f\]\{6\}\$\/i\.test\(raw\) \? raw : '#a78bfa'/,
  'indicatorColor debe tener un accent de reserva visible');

assert.doesNotMatch(src, /vesper_theme_accent_missing/,
  'un token de tema ausente no debe suprimir el marco de debug');

// El nodo se auto-retira tras un tope de seguridad (no queda pegado si Vesper
// se cae a mitad de una captura), pero ese tope no es de 2 minutos.
assert.match(src, /20 \* 60 \* 1000/,
  'el timeout de seguridad del marco no lo quita a los dos minutos');

console.log('CDP_INDICATOR_FALLBACK_OK');

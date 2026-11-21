import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const writer = fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/escritor/escritor.js', 'utf8',
);

// Multipart belongs to the CDP background transport. The legacy DOM writer
// must not own/replay the protocol when Aurora is CDP-authoritative.
assert.match(writer, /const cdpAuthoritative = autoridad === 'cdp_authoritative'/);
assert.match(writer, /multiparte = cdpAuthoritative \? null : await cargarMultipart\(\)/);
assert.match(writer, /Bloque multipart DOM desactivado/);
assert.match(background, /async function _vigiliaEntregarParteMultipart\(/);
assert.match(background, /async function _vigiliaDeliverCdp\(/);
assert.match(background, /via:\s*'cdp_multipart'/);
assert.match(background, /op:\s*'read'/,
  'el ACK debe leerse desde el último turno del asistente por CDP');
assert.doesNotMatch(background, /_vigiliaMultipartDeliveries\.delete\(requestId\)/,
  'el checkpoint en memoria se indexa por sesión, nunca por requestId');
assert.match(background, /const mpKey = _vigiliaMultipartKey\(estado\.owner \|\| \{\}\)/);
assert.match(background, /_vigiliaMultipartDeliveries\.delete\(mpKey\)/);

function extractFunction(source, name) {
  const candidates = [`function ${name}(`, `async function ${name}(`];
  let start = -1;
  for (const marker of candidates) {
    const index = source.indexOf(marker);
    if (index >= 0 && (start < 0 || index < start)) start = index;
  }
  assert.ok(start >= 0, `no se encontró ${name}`);
  const brace = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let i = brace; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`función sin cierre: ${name}`);
}

// Exercise the pure splitting/ACK helpers from the production source rather
// than duplicating their implementation in the test.
const ctx = vm.createContext({ globalThis: null, String, Number, Math });
ctx.globalThis = ctx;
vm.runInContext([
  extractFunction(background, '_vigiliaPartirFeedback'),
  extractFunction(background, '_vigiliaEnvolverParte'),
  extractFunction(background, '_vigiliaEsAckWaiting'),
  'globalThis.__test = { _vigiliaPartirFeedback, _vigiliaEnvolverParte, _vigiliaEsAckWaiting };',
].join('\n'), ctx);

const { _vigiliaPartirFeedback: split, _vigiliaEnvolverParte: wrap, _vigiliaEsAckWaiting: ack } = ctx.__test;
const output = 'línea durable\n'.repeat(500);
const parts = split(output, 3000);
assert.ok(parts.length >= 3, 'un resultado largo debe partirse antes de entrar al composer');
assert.match(wrap(parts[0], 0, parts.length), /AURORA MULTIPART · 1\//);
assert.match(wrap(parts[0], 0, parts.length), /Reply only: waiting/);
assert.doesNotMatch(wrap(parts.at(-1), parts.length - 1, parts.length), /Reply only: waiting/,
  'la última parte no debe pedir otro ACK');

assert.equal(ack('waiting'), true);
assert.equal(ack('## Gemini dijo\n\nwaiting'), true);
assert.equal(ack('## maria dijo\n\nwaiting'), true,
  'una identidad personalizada no debe bloquear el protocolo');
assert.equal(ack('Todavía estoy revisando el archivo completo, así que sigo waiting'), false,
  'una explicación real no debe avanzar el multipart');

console.log('VIGILIA_CDP_MULTIPART_OK');

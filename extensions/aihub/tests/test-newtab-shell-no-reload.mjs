import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync('extensions/aihub/app.js', 'utf8');

// Sólo 2 rutas reescriben el iframe de Vesper, y ambas dejan rastro en consola.
assert.match(app, /console\.warn\('\[vesper-shell\] recargando iframe Vesper'/,
  'todo reload del iframe Vesper debe loguearse (diagnóstico de "se actualizó solo")');

// connect() no debe recargar un iframe que YA está en la UI del server, salvo
// retry explícito. Antes: un visibilitychange durante "pending" (connect lento
// por muchos iframes) reentraba y reseteaba el layout.
const connectBody = app.slice(app.indexOf('async function connect'), app.indexOf('function loadFrame'));
assert.match(connectBody, /const yaEnUI = frame\.src && frame\.src !== 'about:blank' && frame\.src\.startsWith\(server\.url \+ '\/ui\/'\)/,
  'connect() detecta si el iframe ya está en la UI de este server');
assert.match(connectBody, /if \(yaEnUI && !forceFresh\) return;/,
  'connect() no recarga un iframe ya cargado salvo retry explícito');

// El visibilitychange sólo recupera si NO hay UI (arranque en frío / error).
const visBody = app.slice(app.indexOf("addEventListener(\"visibilitychange\""));
assert.match(visBody, /const sinUI = !frame\.src \|\| frame\.src === "about:blank"/,
  'la recuperación por visibilitychange se limita a "no hay UI cargada"');
assert.match(visBody, /sinUI && status\.dataset\.state !== "ok"/,
  'no reconectar si ya está "ok" y el iframe tiene Vesper');
assert.doesNotMatch(visBody, /status\.dataset\.state === "pending"[\s\S]{0,40}\)\s*\{\s*connect\(\);/,
  'ya no basta con estar "pending" para relanzar connect()');

console.log('NEWTAB_SHELL_NO_RELOAD_OK');

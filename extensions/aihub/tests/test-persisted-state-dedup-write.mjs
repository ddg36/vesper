import assert from 'node:assert/strict';
import fs from 'node:fs';

// Bug real reportado por el usuario, visto en los logs del server: un poll de
// 2.5s en ai-chat.js (discover() de tabs externas) llama
// setActiveExternalTabId(current => current) en el caso común de "nada
// cambió" -- pero usePersistedState hacía PUT a /db/ajustes en CADA llamada,
// sin comparar contra el valor anterior. Resultado: PUT a la misma clave por
// siempre, cada 2.5s, multiplicado por cada pestaña/sidepanel que tuviera
// montado ese mismo estado -- exactamente el "bombardeo de solicitudes
// fantasma" que se veía en los logs del backend.

const src = fs.readFileSync('ui/components/shared/persisted-state.js', 'utf8');

const setPersisted = src.slice(src.indexOf('function setPersisted'), src.indexOf('return [value, setPersisted, hydrated];'));
assert.match(setPersisted, /const serialized = JSON\.stringify\(resolved\);/);
assert.match(setPersisted, /if \(serialized === raw\.current\) return resolved;/,
  'debe cortar ANTES de escribir si el valor resuelto es idéntico al que ya está persistido');
// El corte temprano debe pasar ANTES del putJSON, no después -- si no, el
// fetch ya salió y el "fix" no evitó nada.
const idxCorte = setPersisted.indexOf('if (serialized === raw.current) return resolved;');
const idxPut = setPersisted.indexOf('putJSON(');
assert.ok(idxCorte >= 0 && idxPut >= 0 && idxCorte < idxPut,
  'el corte por valor sin cambios debe ocurrir antes de llamar a putJSON');

console.log('PERSISTED_STATE_DEDUP_WRITE_OK');

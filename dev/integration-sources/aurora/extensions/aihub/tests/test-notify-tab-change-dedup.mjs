import assert from 'node:assert/strict';
import fs from 'node:fs';

// Bug real reportado por el usuario: abrir/activar una conversación de
// ChatGPT mandaba el mismo aviso de "cambio de tab" 2-3 veces seguidas (visto
// en los logs: "ext tab change tipo=web url=...chatgpt.com/c/..." repetido y
// tres POST /ext/tab-change casi simultáneos). Causa: chrome.tabs.onActivated
// Y chrome.tabs.onUpdated(status:'complete') disparan los dos para el MISMO
// cambio real (activar la tab, después que termine de cargar), y
// notifyTabChange no comparaba contra el aviso anterior antes de mandarlo por
// WS, runtime.sendMessage y HTTP.

const bg = fs.readFileSync('extensions/aihub/background.js', 'utf8');

assert.match(bg, /let _lastNotifiedTabChangeKey = '';/);

const fn = bg.slice(bg.indexOf('async function notifyTabChange'), bg.indexOf('chrome.tabs.onActivated.addListener'));
assert.match(fn, /const \{ ts: _ts, \.\.\.stable \} = payload;/,
  'debe comparar sin "ts" -- si no, todo aviso se ve "distinto" solo por el timestamp');
assert.match(fn, /const key = JSON\.stringify\(stable\);/);
assert.match(fn, /if \(key === _lastNotifiedTabChangeKey\) return;/,
  'un aviso idéntico al último no debe volver a mandarse por WS/runtime/HTTP');
assert.match(fn, /_lastNotifiedTabChangeKey = key;/);

// El corte debe ocurrir ANTES de los tres envíos (WS, runtime.sendMessage,
// fetch a /ext/tab-change) -- si no, el "fix" llega tarde y ya salieron.
const idxCorte = fn.indexOf('if (key === _lastNotifiedTabChangeKey) return;');
const idxWs = fn.indexOf('_extWs.send(');
const idxRuntime = fn.indexOf('chrome.runtime.sendMessage(');
const idxFetch = fn.indexOf("fetch(AURORA + '/ext/tab-change'");
assert.ok([idxWs, idxRuntime, idxFetch].every(i => i > idxCorte),
  'el corte por aviso repetido debe pasar antes de los tres envíos, no después');

console.log('NOTIFY_TAB_CHANGE_DEDUP_OK');

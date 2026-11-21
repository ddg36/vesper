// Al enviar/detener, varios sitios re-enfocan su composer y le sacan el foco a
// quien escribe un attach message en el panel de Aurora. clickKeepingFocus
// (relay-utils) captura el foco real, corta el bucle de re-foco de ChatGPT
// (blur del composer) y lo devuelve. Todos los relays que clickean "Enviar"
// deben usarlo.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const R = 'extensions/aihub/content-scripts/relay';
const utils = fs.readFileSync(`${R}/relay-utils.js`, 'utf8');

assert.match(utils, /function activeElementDeep/);
assert.match(utils, /el\.shadowRoot && el\.shadowRoot\.activeElement/, 'perfora shadow roots (panel de Aurora)');
assert.match(utils, /function clickKeepingFocus/);
assert.match(utils, /ahora\?\.blur\?\.\(\)/, 'blur del composer del sitio antes de devolver el foco (corta el bucle de ChatGPT)');
assert.match(utils, /addEventListener\('focusin', guard, true\)/, 'guard contra re-foco async');
assert.match(utils, /pointerdown', abort/, 'un click real del usuario cancela el guard');
assert.match(utils, /activeElementDeep, clickKeepingFocus,/, 'exportados en relay.utils');

const PROVIDERS = ['chatgpt', 'deepseek', 'meta', 'gemini', 'grok', 'qwen', 'kimi', 'poe', 'perplexity', 'claude', 'generic'];
for (const provider of PROVIDERS) {
  const src = fs.readFileSync(`${R}/providers/relay-${provider}.js`, 'utf8');
  const sSubmit = src.indexOf('submit(');
  const sStop = src.indexOf('stopGeneration()');
  const submitZona = src.slice(sSubmit, src.indexOf('},', sSubmit) + 2);
  const stopZona = src.slice(sStop, src.indexOf('},', sStop) + 2);
  for (const [name, zona] of [['submit', submitZona], ['stopGeneration', stopZona]]) {
    assert.match(zona, /clickKeepingFocus|clickBtn\(|clickSinRobarFoco\(/,
      `${provider}: ${name} debe preservar el foco al clickear (attach message)`);
    for (const m of zona.matchAll(/button\.click\(\)/g)) {
      const antes = zona.slice(Math.max(0, m.index - 40), m.index);
      assert.match(antes, /else |: b\.click/,
        `${provider}: ${name} — button.click() crudo sólo como fallback`);
    }
  }
}

// ChatGPT: los fallbacks paste/execCommand exigen foco — deben devolverlo.
const gpt = fs.readFileSync(`${R}/providers/relay-chatgpt.js`, 'utf8');
assert.match(gpt, /devolverFoco/, 'chatgpt insertText devuelve el foco tras el paste/execCommand');
assert.match(gpt, /activeElementDeep\?\.\(\)/, 'chatgpt captura el foco real antes de input.focus()');

// Claude: execCommand necesita foco SIEMPRE (fallaba en entrega de fondo con
// "el adapter rechazó insertText sin foco"). Debe enfocar y restaurar.
const claude = fs.readFileSync(`${R}/providers/relay-claude.js`, 'utf8');
const claudeInsert = claude.slice(claude.indexOf('insertText(input, text)'), claude.indexOf('submit('));
assert.doesNotMatch(claudeInsert, /if \(!preserveFocus\) input\.focus\(\)/,
  'claude insertText no debe saltear el focus en preserveFocus — execCommand lo exige');
assert.match(claudeInsert, /const focoPrevio = activo\(\)[\s\S]*input\.focus\(\)[\s\S]*devolverFoco\(\)/,
  'claude insertText captura el foco previo, enfoca el composer y lo restaura');

console.log('RELAY_FOCUS_PRESERVE_OK');

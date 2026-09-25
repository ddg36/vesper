import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const [ui, cdp, css, sessions] = await Promise.all([
  fs.readFile('ui/modules/ai-chat/view/ai-chat.js', 'utf8'),
  fs.readFile('extensions/aihub/background/cdp-deliver.js', 'utf8'),
  fs.readFile('ui/components/ai-chat/aurora-grid-sessions.css', 'utf8'),
  fs.readFile('ui/components/ai-chat/external-tab-sessions.js', 'utf8'),
]);

assert.match(ui, /isProviderConversationUrl\('chatgpt'/, 'Cloud ChatGPT debe distinguir portada de conversación propia');
assert.match(ui, /externalTabSessions\.find\(session => session\.provider === 'chatgpt'\)/, 'debe preferir una tab real ChatGPT disponible');
assert.match(ui, /setActiveExternalTabId\(real\.id\)/, 'debe activar la tab autenticada');
assert.match(ui, /mirror_input/, 'el espejo debe reenviar interacción por el canal CDP exacto');
assert.match(ui, /onPointerDown=/, 'el espejo debe aceptar click humano');
assert.match(ui, /onWheel=/, 'el espejo debe aceptar scroll humano');
assert.match(ui, /onKeyDown=/, 'el espejo debe aceptar teclado humano');
assert.match(cdp, /esInteraccionEspejo = op === 'mirror_input'/);
assert.match(cdp, /mirror_input requiere tabId exacto/, 'la ruta interactiva no debe seleccionar targets por host');
assert.match(cdp, /Input\.dispatchMouseEvent/);
assert.match(cdp, /Input\.insertText/);
assert.match(cdp, /Input\.dispatchKeyEvent/);
assert.match(css, /vesper-tab-mirror__viewport:focus-visible/);
assert.match(sessions, /source !== 'chrome\.tabs'/, 'sólo tabs físicas confirmadas pueden convertirse en espejo');
assert.doesNotMatch(ui, /chrome\.cookies|localStorage|chrome\.storage/, 'la reutilización no debe copiar auth ni meter browser storage en AI Chat');

console.log('AI_CHAT_REUSE_AUTHENTICATED_TAB_OK');

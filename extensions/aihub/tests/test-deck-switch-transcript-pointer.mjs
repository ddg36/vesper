import assert from 'node:assert/strict';
import fs from 'node:fs';

const aiChat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');
const features = fs.readFileSync('ui/modules/ajustes/scripts/features.js', 'utf8');

// --- Guard de fuente -------------------------------------------------------
// El click en la pestaña del deck (VesperSlider onSelect) entra por
// seleccionarCloudSession. Para una sesión de la NUBE el iframe es la fuente de
// verdad: el transcript de arriba lo espeja, no un chat Pi cacheado. Sólo con
// el flag `cloudPiConvergence` on (Pi maneja el estado) se reapunta chatActualId
// al chat de respaldo. Off por defecto.
assert.ok(features.includes('cloudPiConvergence: false'),
  'features.js debe declarar cloudPiConvergence:false por defecto');

const cuerpo = aiChat.match(/const seleccionarCloudSession = useCallback\(\(sessionId\) => \{[\s\S]*?\n  \}, \[[^\]]*\]\);/)?.[0] || '';
assert.ok(cuerpo, 'seleccionarCloudSession debe existir');
assert.match(cuerpo, /commandFeaturesVal\.cloudPiConvergence\s*\n?\s*\?\s*\(cloudSessionChats\[String\(session\.id\)\] \|\| null\)\s*\n?\s*: null/,
  'el reapunte al chat Pi de respaldo debe estar detrás del flag cloudPiConvergence');
assert.match(cuerpo, /if \(mapped\) chatActualId\.value = mapped/,
  'con el flag on sigue reapuntando la transcripción');
assert.match(cuerpo, /commandFeaturesVal\.cloudPiConvergence\]\);/,
  'el flag debe estar en las deps del callback');

// --- Simulación de comportamiento ---------------------------------------
// Modelo fiel del switch de sesión + puntero de transcripción, con el estado
// real observado en la DB del usuario (dos sesiones ChatGPT).
function makeDeck(inicial, { cloudPiConvergence }) {
  let activeCloudSessionId = inicial.activeCloudSessionId;
  let chatActualId = inicial.chatActualId;
  const cloudSessions = inicial.cloudSessions;
  const cloudSessionChats = inicial.cloudSessionChats;

  function seleccionarCloudSession(sessionId) {
    const session = cloudSessions.find(s => s.id === sessionId);
    if (!session) return;
    if (sessionId !== activeCloudSessionId) {
      activeCloudSessionId = session.id;
      const mapped = cloudPiConvergence
        ? (cloudSessionChats[String(session.id)] || null)
        : null;
      if (mapped) chatActualId = mapped;
    }
  }
  return {
    seleccionarCloudSession,
    get activeCloudSessionId() { return activeCloudSessionId; },
    get chatActualId() { return chatActualId; },
  };
}

const S1 = 'd233f904-829d-4a72-8e69-aa3bfc5bc92f';
const S2 = 'bb13ce66-1d53-455f-86d7-7a73b4b3ffa6';
const CHAT_LOCAL = 42; // chat Pi local activo antes de tocar el deck

// Flag OFF (default): la nube es su iframe. Cambiar de pestaña NO arrastra la
// conversación de otra sesión al transcript — lo espeja el mirror del iframe.
const deck = makeDeck({
  activeCloudSessionId: S1,
  chatActualId: CHAT_LOCAL,
  cloudSessions: [{ id: S1, provider: 'chatgpt' }, { id: S2, provider: 'chatgpt' }],
  cloudSessionChats: { [S1]: 1788938755012, [S2]: 1788939309987 },
}, { cloudPiConvergence: false });

deck.seleccionarCloudSession(S2);
assert.equal(deck.activeCloudSessionId, S2, 'la sesión activa cambia a ChatGPT 2');
assert.equal(deck.chatActualId, CHAT_LOCAL,
  'con el flag off, elegir una sesión cloud no reapunta chatActualId a un chat Pi viejo');

deck.seleccionarCloudSession(S1);
assert.equal(deck.chatActualId, CHAT_LOCAL,
  'volver a ChatGPT 1 tampoco arrastra su chat de respaldo — el iframe manda');

// Flag ON: Pi maneja el estado, el transcript sigue al chat de respaldo.
const deckConv = makeDeck({
  activeCloudSessionId: S1,
  chatActualId: 1788938755012,
  cloudSessions: [{ id: S1, provider: 'chatgpt' }, { id: S2, provider: 'chatgpt' }],
  cloudSessionChats: { [S1]: 1788938755012, [S2]: 1788939309987 },
}, { cloudPiConvergence: true });

deckConv.seleccionarCloudSession(S2);
assert.equal(deckConv.chatActualId, 1788939309987,
  'con convergencia on, el transcript sigue a la sesión elegida');

console.log('OK — flag off: el deck no arrastra conversaciones entre sesiones cloud; on: sigue el chat Pi');

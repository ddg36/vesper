import assert from 'node:assert/strict';
import fs from 'node:fs';

// Fase 2b: con el flag stateful, una sesión cloud/tab del deck se rutea por el
// loop de Pi (sendToAIChat + cloud_endpoint + model vesper::<prov>), no por
// enviarACloud. Con el flag off, cero cambios.

const aiChat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');

const enviar = aiChat.slice(
  aiChat.indexOf('const enviarMensaje = useCallback'),
  aiChat.indexOf('const enviarMensaje = useCallback')
    + aiChat.slice(aiChat.indexOf('const enviarMensaje = useCallback')).indexOf('\n  }, [mensaje,'),
);
assert.ok(enviar.length > 1000, 'enviarMensaje slice must exist');

// converged gate: flag `cloudPiConvergence` on + sesión deck + sin adjuntos + no comando.
// Con el flag off (default) la nube va por enviarACloud y el iframe manda.
assert.match(enviar, /const converged = commandFeaturesVal\.cloudPiConvergence\s*\n?\s*&& !!_deckSession && !!_deckSession\.provider && !_attachments/);
assert.ok(
  fs.readFileSync('ui/modules/ajustes/scripts/features.js', 'utf8').includes('cloudPiConvergence: false'),
  'features.js debe declarar cloudPiConvergence:false por defecto',
);
// las dos ramas legacy sólo corren cuando NO está convergida
assert.match(enviar, /mostrandoExternalTab && !converged &&/);
assert.match(enviar, /mostrandoCloud && !converged &&/);
// crea/mapea el chat de respaldo sólo al enviar
assert.match(enviar, /let cid = cloudSessionChatId\(_deckSession\)/);
assert.match(enviar, /setCloudSessionChats\(p => \(\{ \.\.\.\(p && typeof p === 'object' \? p : \{\}\), \[String\(_deckSession\.id\)\]: cid \}\)\)/);
// endpoint explícito + override de modelo por-envío (nunca muta modeloSeleccionado)
assert.match(enviar, /await resolvePiCloudEndpoint\(chatActualId\.value, converged \? _deckSession : null,[\s\S]{0,100}createMissing: crearCloudSession/);
assert.match(enviar, /converged && piCloudEndpoint\s*\n?\s*\? `vesper::\$\{piCloudEndpoint\.providerId\}` : modeloSeleccionado\.value/);

// el mapeo se persiste y se poda por pane vivo
assert.match(aiChat, /aiChat_cloud_session_chats_v1/);
assert.match(aiChat, /k\.startsWith\('tab:'\) \|\| livePanes\.has\(k\)/);

// rendering: la transcripción convergida usa el path Pi, no cloudHistorialPropio
assert.match(aiChat, /mostrandoCloud && !convergedActive/);
assert.match(aiChat, /mostrandoExternalTab && !convergedActive/);

console.log('CLOUD_CONVERGED_ROUTING_OK');

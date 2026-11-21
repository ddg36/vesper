import assert from 'node:assert/strict';
import fs from 'node:fs';

// Encontrado en vivo por CDP, reproducido varias veces: ChatGPT a veces mete
// la respuesta REAL (con tool incluida) dentro de su indicador de "sigue
// pensando" en vivo -- no es razonamiento real (OpenAI nunca expone el CoT
// verdadero), es un error de clasificación del cliente. Al terminar de
// streamear sin producir un mensaje final "de verdad", ese contenido se borra
// del DOM sin dejar ni un <pre> ni un botón "Thought for…": el ciclo agéntico
// se quedaba sin nada que leer y moría ahí, desperdiciando una tool completa.
// Exclusivo de ChatGPT -- otros proveedores (DeepSeek) sí exponen su
// pensamiento real y ese no debe tocarse.

const relay = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8');

assert.match(relay, /const pensamientoFalsoCapturado = \{ texto: '' \};/,
  'debe existir un único casillero global de rescate (no por turno: ChatGPT reemplaza el nodo DOM entero al borrar)');

const instalar = relay.slice(
  relay.indexOf('const instalarCapturaPensamientoFalso'),
  relay.indexOf('const limpiarMarcaPensando'),
);
assert.match(instalar, /new MutationObserver/,
  'debe capturar en vivo con un MutationObserver, no con polling periódico');
assert.match(instalar, /Boolean\(visibleStop\(\)\)/,
  'sólo debe capturar mientras ChatGPT está generando');
assert.match(instalar, /pensamientoFalsoCapturado\.texto = '';\s*\n\s*\/\/ El botón Stop/,
  'al arrancar una generación nueva debe descartar lo que quedó de la anterior');
assert.match(instalar, /document\.querySelectorAll\('section\[data-turn="assistant"\]'\)/,
  'debe apuntar a la section del asistente por data-turn, no por el testid genérico que también matchea turnos de usuario');
assert.match(instalar, /markdownRoots\(textRoots\(turno\), utils\)/,
  'debe reconstruir markdown con cercos igual que el camino normal de lectura -- innerText no rinde ```json y el validador nunca encontraría nada que ejecutar');

// Idempotente A PROPÓSITO -- regresión real encontrada en vivo: si el
// rescate se marca "consumido" tras la primera lectura, el watcher de
// background (que exige 2 lecturas IDÉNTICAS seguidas antes de actuar) ve
// contenido en la primera pasada y vacío en la segunda, nunca coinciden, y
// ni ejecuta la tool ni entrega el feedback de error -- exactamente el "ya
// no lo detecta automáticamente" reportado. Lo único que debe limpiar el
// buffer es el reset al arrancar una generación nueva.
assert.match(relay, /const recuperarPensamientoFalso = \(\) => \{\s*const texto = limpiarMarcaPensando\(pensamientoFalsoCapturado\.texto\);\s*return texto \? `\$\{MARCA_RESCATE_PENSAMIENTO_FALSO\}\\n\$\{texto\}` : '';\s*\};/,
  'el rescate debe ser idempotente: repetir la lectura sin haber arrancado una generación nueva debe devolver lo mismo');
assert.match(relay, /AURORA_INTERNAL_FAKE_THINKING_RESCUE_V1/,
  'el rescate debe conservar su procedencia hasta el validador para poder avisar al modelo');
assert.doesNotMatch(relay, /pensamientoFalsoCapturado\.consumido/,
  'no debe quedar ningún flag de una sola lectura -- eso fue la causa de la regresión');

// readAssistant debe usar el rescate SÓLO como último recurso, después de
// agotar markdown/codeMirror/texto plano normales, y sólo si ya no está
// generando (nunca usar un rescate a mitad de streaming).
const readAssistant = relay.slice(
  relay.indexOf('readAssistant: turn =>'),
  relay.indexOf('getTurnId: turn =>'),
);
assert.match(readAssistant, /if \(textoPlano\) return conToolRescatada\(turn, textoPlano, codeMirror\);/);
assert.match(readAssistant, /if \(!visibleStop\(\)\) \{\s*\n\s*const rescatado = recuperarPensamientoFalso\(\);/,
  'el rescate sólo debe usarse cuando markdown, codeMirror y texto plano dieron vacío, y nunca mientras sigue generando');

assert.match(relay, /instalarCapturaPensamientoFalso\(\);/,
  'la captura debe instalarse al cargar el adapter, antes de que arranque cualquier generación');

// Pedido explícito: "Worked for…" debe auto-expandirse solo, sin esperar a
// Reprocesar ni a que alguien lea el turno. El mismo observer (ya instalado
// para el rescate) también barre y expande, más un pase inicial (para lo que
// ya estaba colapsado al cargar) y un latido periódico (para una página
// quieta sin cambios ya no debe forzar trabajo repetido en el DOM).
assert.match(instalar, /for \(const turno of \[\.\.\.document\.querySelectorAll\('section\[data-turn="assistant"\]'\)\]\.slice\(-2\)\) \{\s*\n\s*try \{ expandirTrabajoNativo\(turno\); \} catch \(_\) \{\}\s*\n\s*\}/,
  'el observer debe auto-expandir "Worked for…" en cada mutación, no sólo capturar pensamiento falso');
const instalarCompleto = relay.slice(
  relay.indexOf('const instalarCapturaPensamientoFalso'),
  relay.indexOf('const soloTurnosDeAsistente'),
);
assert.match(instalarCompleto, /const barrerWorked = \(\) => \{/,
  'debe existir un pase reusable de auto-expandir "Worked for…" en todo el turno');
assert.match(instalarCompleto, /barrerWorked\(\);\s*\n\s*ultimoBarridoDom = cambiosDom;\s*\n\s*try \{ globalThis\.setInterval\?\.\(\(\) => \{[\s\S]*?ultimoBarridoDom !== cambiosDom[\s\S]*?barrerWorked\(\);[\s\S]*?\}, 5000\); \} catch \(_\) \{\}/,
  'el historial inicial se barre y los latidos posteriores sólo escanean cuando el DOM cambió');

// El rescate debe alcanzar TANTO al ciclo automático (vía driver.leerTurno,
// ya cubierto arriba) COMO a la captura CDP (tool_snapshot / Reprocesar):
// ambos leían scope.innerText crudo para ChatGPT, que da vacío cuando el
// turno se borró -- sin este fallback, Reprocesar caía al turno anterior
// (un "Worked" o uno normal) en vez de rescatar el pensamiento falso del
// ÚLTIMO turno, que es el que en verdad hay que reprocesar.
const deliver = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const snapshotStart = deliver.indexOf('tool_snapshot: () => `(async () => {');
const replayStart = deliver.indexOf('search_tool_last: () => `(async () => {');
const snapshot = deliver.slice(snapshotStart, replayStart);
const replay = deliver.slice(replayStart, deliver.indexOf('// Sólo despierta el frame', replayStart));
assert.match(snapshot, /if \(scope && p\.id === 'chatgpt' && !texto\.trim\(\)\) \{\s*\n\s*try \{ texto = String\(p\.observe\?\.readAssistant\?\.\(turno\) \|\| ''\); \} catch \(_\) \{\}\s*\n\s*\}/,
  'tool_snapshot debe caer a readAssistant (que sabe del rescate) cuando innerText da vacío');
assert.match(replay, /if \(provider\.id === 'chatgpt' && !texto\.trim\(\)\) \{\s*\n\s*try \{ texto = String\(provider\.observe\?\.readAssistant\?\.\(turno\) \|\| ''\); \} catch \(_\) \{\}\s*\n\s*\}/,
  'search_tool_last (Reprocesar) debe caer a readAssistant en CADA turno que revisa, así el rescate del ÚLTIMO gana antes de mirar uno anterior');

console.log('CHATGPT_FAKE_THINKING_RESCUE_OK');

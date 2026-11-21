import { getPiToolCatalog } from './pi-tool-catalog.js';
import { getJSON } from './api.js';

let vesperCatalogPromise = null;
let auroraCatalogPromise = null;

// Tope de tools por mensaje. Mantener en sync con VIGILIA_MAX_TOOLS en
// src/vigilia/router.py y con VIGILIA_LIMITES en
// extensions/aihub/content-scripts/vigilia/limites.js.
const MAX_TOOLS = 64;

export const TOOL_CONTINUATION = '[Vesper: continue the original task. Read the tool result above. '
 + 'If work remains, emit the next complete tool request using the Vesper format configured '
 + 'for this chat, as the last visible content. Otherwise reply normally. Use vesper_help only '
 + 'if you need the contract.]';

async function getVesperToolCatalog({ refresh = false } = {}) {
 if (refresh ||!vesperCatalogPromise) {
 vesperCatalogPromise = getJSON('/tools').catch(error => {
 console.warn('[Vesper catalog] backend caído, usando catalog vacío', error?.message||error);
 return { tools: [] };
 });
 }
 try {
 return await vesperCatalogPromise;
 } catch {
 return { tools: [] };
 }
}

async function getAuroraToolCatalog({ refresh = false } = {}) {
 if (refresh ||!auroraCatalogPromise) {
 auroraCatalogPromise = getJSON('/tools').catch(error => {
 console.warn('[Aurora catalog] backend caído, usando catalog vacío', error?.message||error);
 return { tools: [] };
 });
 }
 try {
 return await auroraCatalogPromise;
 } catch {
 return { tools: [] };
 }
}

const INTRO_VESPER = [
 'Vesper es una extensión de navegador que te vuelve agéntico: emites un bloque ```json con {tool,args} como último bloque visible de tu mensaje, Vesper lo lee desde fuera del navegador (como si el usuario lo copiara), ejecuta la herramienta real y te devuelve el resultado en el siguiente mensaje.',
 'No es function-calling nativo: no verás estas tools en ningún schema del proveedor, y es normal. Escribir el bloque ES la llamada real — no una simulación, no un ejemplo. No hay API que activar ni permiso que falte.',
 'Formato obligatorio de cada turno agéntico: primero una frase de qué vas a hacer, luego el bloque de la tool. Si querés inspeccionar algo, usá la tool.',
 'CDP está en el puerto 9222 para debugging vía bash (Vesper no tiene tool de debug propia). Para depurar una página, abrí una ventana nueva + tab nueva dedicada y reutilizala. Screenshots: por bash, luego read del archivo.',
 '',
 'Probá con:',
 '```json',
 '{"tool":"vesper_help","args":{}}',
 '```',
];

const XML_INTRO_VESPER = [
 'Vesper es una extensión de navegador que te vuelve agéntico: emites un <tool_call> XML como última parte visible de tu mensaje, Vesper lo valida, ejecuta la herramienta real y te devuelve el resultado en el siguiente mensaje.',
 'No es function-calling nativo del proveedor. Escribir el tool_call ES la llamada real. Para texto o código multilinea usa <![CDATA[...]]> dentro del arg.',
 'Formato obligatorio de cada turno agéntico: primero una frase breve de qué vas a hacer y después el tool_call. Puede ir en un bloque ```xml o suelto como único contenido restante.',
 '',
 'Probá con:',
 '```xml',
 '<tool_call name="vesper_help"><arguments></arguments></tool_call>',
 '```',
];

// Compat: keep old INTRO for Aurora
const INTRO = INTRO_VESPER;
const XML_INTRO = XML_INTRO_VESPER;

const PATHS_POLICY = [
 '',
 'RUTAS: no asumas dónde vive nada. La primera vez que toques el FS en la sesión, averiguá el root real ({"tool":"bash","args":{"command":"pwd"}} o ls sin path) y construí rutas absolutas desde ahí — nunca desde memoria ni de un ejemplo. Si no sabés dónde está un archivo, find/grep. En bash usá siempre / en las rutas (Git Bash/POSIX en Windows también).',
];

const RESPONSE_FORMAT_POLICY = [
 '',
 'CÓMO RESPONDE VESPER: nunca JSON crudo. Primera línea "[tool:{name} OK|ERROR · duración · exit N]" (metadata, no el resultado). Luego el cuerpo, o "(no output)" literal si no imprimió nada (no es error). Luego un párrafo "[Vesper: continue...]" que es un recordatorio, no un mensaje del usuario ni parte del resultado — si ya terminaste, ignoralo.',
 'OK/ERROR es sobre la ejecución, no sobre si la tool existe: bash con exit 1 sale "ERROR · exit 1" aunque el comando corriera bien. Fallos de transporte antes de ejecutar: "session busy" (otra tool corriendo, esperá, no reintentes) · "http {status}" (Vesper rechazó los args, corregí y reintentá) · "timeout/red/cancelled" (fallo de red; si dice que pudo haber corrido, verificá con read/bash antes de repetir un write).',
 'Comillas dobles dentro de un valor JSON: escapalas como \\". Ej: {"tool":"bash","args":{"command":"python x.py \\"arg\\""}}.',
];

const MULTIPLE_TOOLS_POLICY = [
  '',
  `VARIAS TOOLS: escribí un objeto {"tool","args"} por tool, uno tras otro (uno por línea), todos en el MISMO bloque \`\`\`json (máx ${MAX_TOOLS}). Corren en ese orden; si una falla, las demás igual corren. El resultado trae una sección "--- id · tool ---" por tool (el header suma "· partial errors" si alguna falló). Un objeto con JSON roto no corre y aparece como "--- #N · not run ---" con su error: reenviá sólo ese. Si una tool necesita el resultado de otra, mandalas en mensajes separados.`,
];

const FILE_TOOL_POLICY = [
 '',
 'TOOLS DE ARCHIVOS: localizar rutas → find · listar carpeta → ls · buscar texto/líneas → grep · leer → read (el cap de 50KB/2000 líneas es por página; seguí con offset/limit, nunca digas "muy grande") · cambiar fragmentos → edit (oldText literal y único; varios puntos del mismo archivo en un solo edits[]) · crear o reescribir entero → write (content puede ser grande) · correr programas/tests/builds → bash.',
 'No uses bash+Python/heredocs/base64/cat/sed/echo para leer/escribir/editar cuando read/edit/write ya expresan la operación. Si el contenido a escribir cabe en tu respuesta, usá write directo. bash timeout: <30s se sube a 30; sin timeout Vesper usa 150s.',
];

const BROWSER_TOOL_POLICY = [
 '',
 'BROWSER: vesper.tabs.list da id/windowId/title/URL de cada tab. Desde un chat externo no asumas "la tab activa": listá primero y pasá tab_id explícito a capture.page / youtube.capture (pueden apuntar a una tab en segundo plano, no cambies el foco). Con varios browsers conectados agregá browser_instance_id.',
];

const VESPER_DEFINITIONS = [
 '• vesper_help — lista las tools o el schema exacto de una. args: {tool?}.',
 '• artifact_list — lista resultados grandes preservados completos por Vesper. args: {limit?}; max 50.',
 '• artifact_read — lee por rango de bytes o busca texto dentro de un resultado preservado. args: {id, offset?, limit?, query?}; página 32768 por defecto, max 65536.',
 '• forge_submit — envía un draft versionado a Tool Forge; no lo aprueba ni activa. args: {manifest, code}.',
];

const AURORA_DEFINITIONS = VESPER_DEFINITIONS.map(s => s.replace(/vesper_help/g, 'vesper_help').replace(/Vesper/g, 'Vesper'));

const CLOSING_POLICY = [
 '',
 'TABLA RÁPIDA (usá la tool sin preguntar cuál Vesper ni pedir permiso): "corré este comando" → bash · "mostrame el archivo / qué hay en X" → read · "dónde está el archivo X" → find · "qué hay en esta carpeta" → ls · "dónde se menciona X" → grep · "cambiá esta línea / arreglá X" → edit · "creá un archivo con este contenido" → write · "hacé esto y esto" → varios objetos {"tool","args"} seguidos en un mismo bloque, en orden · "qué tools hay" → vesper_help · "estado de Vesper" → vesper.services.health · "qué tabs tengo" → vesper.tabs.list · "capturá esta página" → vesper.capture.page · "transcript de este video" → vesper.youtube.capture · "preguntale a otro modelo" → ask_cloud · "creá una tool nueva" → forge_build. Ante ambigüedad elegí la más específica, no bash.',
 '',
 'PRINCIPIOS: un tool call es una acción real. Investigá antes de modificar, verificá resultados, usá la tool más específica, evitá acciones destructivas. Antes de usar una tool confirmá que el usuario pidió una acción real y que tenés todos los args. Los mensajes de estado/error/continuación de Vesper no son tareas nuevas.',
 'NUNCA: fabricar resultados; asumir que un comando terminó sin confirmación; modificar archivos sin intención del usuario; disparar varias tools independientes como mensajes separados en vez de varios objetos en un mismo bloque; tratar ejemplos de doc como acciones reales; poner el bloque JSON en el razonamiento o en contenido oculto/colapsable.',
 'Si dudás entre explicar o ejecutar: ejecutá.',
];

function usableVesperTool(tool = {}) {
 return tool.name
 &&!tool.requires_approval
 && tool.risk!== 'high';
}

function formatVesperTool(tool) {
 const schema = tool.input_schema || { type: 'object', properties: {} };
 const risk = tool.risk && tool.risk!== 'low'? ` risk=${tool.risk}.` : '';
 return `• ${tool.name} {${formatProperties(schema)}} — ${tool.description}${risk}`;
}

function formatType(rule = {}, depth = 0) {
 if (rule.type === 'array') return `array<${formatType(rule.items || {}, depth + 1)}>`;
 if (rule.type === 'object' && depth < 2) {
 const required = new Set(rule.required || []);
 const fields = Object.entries(rule.properties || {}).map(([name, child]) =>
 `${name}${required.has(name)? '' : '?'}:${formatType(child, depth + 1)}`);
 return `{${fields.join(', ')}}`;
 }
 return rule.type || 'value';
}

function formatProperties(schema = {}) {
 const required = new Set(schema.required || []);
 return Object.entries(schema.properties || {}).map(([name, rule]) => {
 const suffix = required.has(name)? '' : '?';
 const type = formatType(rule);
 return `${name}${suffix}:${type}`;
 }).join(', ');
}

function shortGuidelines(tool) {
 const g = Array.isArray(tool.promptGuidelines)? tool.promptGuidelines : [];
 if (!g.length) return '';
 const first = String(g[0]).split(/(?<=\.)\s/)[0];
 return ` Rules: ${first}`;
}

export async function getVesperToolPrimer({ collaboration = false, refresh = false } = {}) {
 return getCloudToolPrimer({ collaboration, refresh });
}

export async function getCloudToolPrimer({ collaboration = false, refresh = false } = {}) {
 let catalog = { tools: [] };
 let vesperCatalog = { tools: [] };
 let formatSetting = { valor: 'default' };
 
 try {
 const results = await Promise.allSettled([
 getPiToolCatalog({ refresh }),
 getVesperToolCatalog({ refresh }),
 getJSON('/db/ajustes/cloudToolFormat').catch(() => ({ valor: 'default' })),
 ]);
 if (results[0].status === 'fulfilled') catalog = results[0].value;
 if (results[1].status === 'fulfilled') vesperCatalog = results[1].value;
 if (results[2].status === 'fulfilled') formatSetting = results[2].value;
 } catch (e) {
 console.warn('[getCloudToolPrimer] error parcial', e?.message||e);
 }

 const toolFormat = ['default', 'json', 'xml'].includes(formatSetting?.valor)
? formatSetting.valor : 'default';
 const xml = toolFormat === 'xml';
 const definitions = (catalog.tools||[]).map(tool =>
 `• ${tool.name} {${formatProperties(tool.parameters)}} — ${tool.description}${shortGuidelines(tool)}`);
 const collaborationDefinition = collaboration
? ['• panel_send — delivers a message to the other panel. args: {to:"panel1|panel2", message:string}.']
 : [];
 const vesperDefinitions = (vesperCatalog.tools || [])
.filter(usableVesperTool)
.map(formatVesperTool);

 return [
...(xml? XML_INTRO_VESPER : INTRO_VESPER),
 '',
 'TOOLS AVAILABLE IN THIS CHAT:',
 '',
 'PI (archivos y ejecución) — el toolkit agéntico central, para casi toda tarea:',
...definitions,
 '',
 'Vesper — utilidades de sidepanel/navegador, NO tools agénticas de propósito general. Solo si la tarea necesita esa capacidad de browser/sidepanel:',
...VESPER_DEFINITIONS,
...vesperDefinitions,
...collaborationDefinition,
...PATHS_POLICY,
...RESPONSE_FORMAT_POLICY.filter(line =>!xml ||!line.startsWith('Comillas dobles')),
...FILE_TOOL_POLICY,
...MULTIPLE_TOOLS_POLICY,
...BROWSER_TOOL_POLICY,
...CLOSING_POLICY.map(line => xml
? line.replace('poner el bloque JSON', 'poner el tool_call XML')
 : line),
 ].join('\n');
}

export const CLOUD_TOOL_PRIMER_VESPER = [
...INTRO_VESPER,
 '',
 'TOOLS AVAILABLE IN THIS CHAT:',
...VESPER_DEFINITIONS,
].join('\n');

// Compat legacy exports for Aurora

export const CLOUD_TOOL_PRIMER = CLOUD_TOOL_PRIMER_VESPER;
export async function getAuroraToolPrimer(o){ return getCloudToolPrimer(o); }

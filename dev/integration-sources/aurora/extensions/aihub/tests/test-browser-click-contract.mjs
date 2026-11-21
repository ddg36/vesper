import assert from 'node:assert/strict';
import fs from 'node:fs';

const tools = fs.readFileSync('src/tools/builtin.py', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const pageAgent = fs.readFileSync('extensions/aihub/background/page-agent.js', 'utf8');

// La tool segura siempre parte de un snapshot nuevo: los índices no sobreviven
// un cambio de página ni pueden apuntar silenciosamente a otro control.
assert.match(tools, /async def _browser_preparar_accion[\s\S]*?_leer_browser_snapshot[\s\S]*?ext_cmd\("page_snapshot"[\s\S]*?nodeId[\s\S]*?"El control cambió/,
  'cada acción debe comparar identidad del último read con un snapshot fresco');
assert.match(tools, /async def _browser_actuar[\s\S]*?_browser_preparar_accion[\s\S]*?nuevo\.get\("riesgoso"\)[\s\S]*?"expectedNodeId"[\s\S]*?"firma": snap\.get\("firma"\)/,
  'click debe bloquear riesgos y transportar firma e identidad al puente');
assert.match(tools, /async def browser_click_confirm[\s\S]*?_browser_actuar\(args, caller, accion="clic", permitir_riesgoso=True\)/,
  'el único camino que habilita irreversibles debe ser click_confirm');

// El bridge actúa sobre tabs propias; para tabs del usuario depende del modo
// de acceso (Ajustes → Permisos → Acceso a tus pestañas): 'allow' permanente,
// 'ask' con grant de aurora.tabs.list, o 'workspace' que nunca toca tabs
// ajenas. Un tabId adivinado sigue rechazado en modo 'ask'.
assert.match(background, /const propia = await AuroraLlmWorkspace\.esPropia\(params\?\.owner, tabId\)[\s\S]*?if \(!propia\) \{[\s\S]*?_ensureUserTabAccess\(\)[\s\S]*?modo === 'allow'[\s\S]*?modo === 'ask' && _hasExplicitUserTabGrant\(params\?\.owner, tabId\)[\s\S]*?if \(!autorizada\)/,
  'page_act debe exigir workspace propio o autorización según el modo de acceso a pestañas');
assert.match(background, /const salida = await AuroraPageAgent\.actuar\(tabId, \{[\s\S]*?idx: params\?\.idx[\s\S]*?ref: String\(params\?\.ref \|\| ''\)[\s\S]*?firmaEsperada: params\?\.firma \|\| null,[\s\S]*?expectedNodeId: params\?\.expectedNodeId[\s\S]*?expectedUrl: params\?\.expectedUrl[\s\S]*?expectedLabel: params\?\.expectedLabel[\s\S]*?aprobado: params\?\.aprobado === true/,
  'page_act debe transportar identidad real del nodo, snapshot y aprobación');

// El dispatcher de página vuelve a resolver el elemento y realiza la mutación
// con CDP; el helper DOM legado está explícitamente deshabilitado.
assert.match(pageAgent, /function _resolver\(payload\)[\s\S]*?firmaEsperada[\s\S]*?actual !== firmaEsperada[\s\S]*?página cambió desde el snapshot/,
  'el PageAgent debe rechazar un snapshot obsoleto antes de actuar');
assert.match(pageAgent, /async function actuar\(tabId, payload\)[\s\S]*?resolved\.riesgoso && payload\.aprobado !== true[\s\S]*?_conCdp\(tabId, target => _clickCdp\(target, resolved\.x, resolved\.y\)\)/,
  'el clic indexado debe conservar el gate de riesgos y despacharse por CDP');
assert.match(pageAgent, /function _actuar\(\) \{ return \{ ok: false, error: 'legacy_dom_action_disabled' \}; \}/,
  'ninguna acción real debe recaer en el mutador DOM legado');

console.log('BROWSER_CLICK_CONTRACT_OK');

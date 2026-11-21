// CAPA 2: deteccion comun de "¿esto es una Aurora Tool?".
//
// Los providers (capa 3) solo deben declarar COMO se renderiza su codigo
// (codeBlock.readers). Decidir si un bloque ES una tool es una pregunta comun
// que resuelve el contrato unico __vigiliaValidar. Antes cada provider usaba
// JSON.parse crudo y divergia: con JSON multilinea (saltos crudos) fallaba y el
// turno quedaba como "no finalizado" (entrega colgada, tool no reconocida).
//
// Este test carga relay-utils + validar.js y verifica esToolValida,
// leerToolDeTurno y objetoEsTool, incluyendo el respaldo cuando el validador
// todavia no arranco (carrera durante la carga de Vigilia).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// --- helpers minimos que relay-utils espera del entorno ---
const mkCtx = ({ conValidador = true } = {}) => {
  const ctx = { globalThis: null, console, document: { documentElement: { dataset: {} } }, window: {} };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.createContext(ctx);
  if (conValidador) {
    vm.runInContext(readFileSync('extensions/aihub/content-scripts/vigilia/limites.js', 'utf8'), ctx);
    vm.runInContext(readFileSync('extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8'), ctx);
  }
  // Stubs de DOM que relay-utils toca al cargar (no se ejercitan aca).
  ctx.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  vm.runInContext(readFileSync('extensions/aihub/content-scripts/relay/relay-utils.js', 'utf8'), ctx);
  return ctx;
};

// El relay se registra en globalThis.__auroraRelayV2.utils
const utilsDe = ctx => ctx.__auroraRelayV2.utils;

// --- 1. Con validador cargado: esToolValida usa el contrato unico ---
{
  const ctx = mkCtx({ conValidador: true });
  const u = utilsDe(ctx);
  assert.equal(typeof u.esToolValida, 'function', 'esToolValida exportado');
  assert.equal(typeof u.leerToolDeTurno, 'function', 'leerToolDeTurno exportado');
  assert.equal(typeof u.objetoEsTool, 'function', 'objetoEsTool exportado');

  // Tool simple en fence: valida.
  assert.equal(u.esToolValida('```json\n{"tool":"bash","args":{"command":"ls"}}\n```'), true, 'tool simple valida');

  // JSON multilinea con saltos crudos: el validador lo repara => valida.
  const multi = '```json\n{"tool":"bash","args":{"command":"echo a\necho b"}}\n```';
  assert.equal(u.esToolValida(multi), true, 'JSON multilinea valida (fix del lector)');

  // Fence sin etiqueta json pero con forma de tool: el validador lo rescata.
  assert.equal(u.esToolValida('```\n{"tool":"read","args":{"path":"/a"}}\n```'), true, 'fence sin etiqueta se rescata');

  // Prosa / JSON no-tool: no valida.
  assert.equal(u.esToolValida('hola mundo'), false, 'prosa no es tool');
  assert.equal(u.esToolValida('```json\n{"foo":"bar"}\n```'), false, 'JSON sin tool no valida');

  // objetoEsTool sobre un bruto suelto.
  assert.equal(u.objetoEsTool('{"tool":"bash","args":{"command":"ls"}}'), true, 'objeto suelto valido');
  assert.equal(u.objetoEsTool('{"tool":"bash"}'), false, 'objeto sin args no valida');

  console.log('CAPA2_CON_VALIDADOR_OK');
}

// --- 2. Sin validador (carrera de arranque): respaldo con JSON.parse ---
{
  const ctx = mkCtx({ conValidador: false });
  const u = utilsDe(ctx);

  // esToolValida sin validador => false (no hay autoridad todavia).
  assert.equal(u.esToolValida('```json\n{"tool":"bash","args":{"command":"ls"}}\n```'), false,
    'sin validador, esToolValida no inventa');

  // objetoEsTool cae a la heuristica JSON.parse: tool simple si, multilinea no.
  assert.equal(u.objetoEsTool('{"tool":"bash","args":{"command":"ls"}}'), true,
    'respaldo reconoce tool simple');
  assert.equal(u.objetoEsTool('{"tool":"bash"}'), false, 'respaldo exige args');
  assert.equal(u.objetoEsTool('{ no json'), false, 'respaldo rechaza basura');

  console.log('CAPA2_SIN_VALIDADOR_OK');
}

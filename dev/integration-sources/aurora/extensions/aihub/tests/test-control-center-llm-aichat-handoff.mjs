import assert from 'node:assert/strict';
import fs from 'node:fs';

const control = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const chat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');
const handoffs = fs.readFileSync('ui/components/shared/handoffs.js', 'utf8');

assert.match(handoffs, /export const aiChatModelHandoff = signal\(null\)/,
  'LLM -> AI Chat usa un handoff en memoria de un solo uso');
assert.match(control, /providerId: model\.provider_id \|\| provider\.id \|\| ''/,
  'Control Center conserva el id técnico del provider, no sólo su label');
assert.match(control, /Usar en AI Chat/,
  'cada modelo descubierto expone la acción de uso directo');
assert.match(control, /usePersistedState\('aurora_llm_preferred_model', null\)/,
  'el modelo preferido se persiste con el estado durable de Aurora');
assert.match(control, /const capabilities = \['all', 'tool_calls', 'vision', 'reasoning', 'embeddings', 'json_mode', 'streaming'\]/,
  'LLM filtra por capabilities reales del backend');
assert.match(control, /normalizedQuery = query\.trim\(\)\.toLowerCase\(\)/,
  'LLM ofrece búsqueda local estable');
assert.match(control, /enabledCaps[\s\S]{0,260}includes\(normalizedQuery\)/,
  'la búsqueda cubre nombre, provider y capabilities');
assert.match(control, /Number\(isPreferred\(b\)\) - Number\(isPreferred\(a\)\)/,
  'el preferido se ordena arriba de la lista');
assert.match(control, /Marcar preferido/, 'cada modelo puede fijarse como preferido');
assert.match(control, /Quitar preferido/, 'el preferido puede limpiarse sin borrar modelos');
assert.match(control, /Modelo preferido/, 'la selección preferida queda visible en la tarjeta');
assert.match(control, /Sin coincidencias/, 'la UI distingue filtros vacíos de ausencia de providers');
assert.match(control, /aiChatModelHandoff\.value = \{/,
  'la acción publica el selector estructurado');
assert.match(control, /setTab\('aiChat'\)/,
  'la acción navega a AI Chat');
assert.match(chat, /async function applyModelHandoff\(catalog = modelosDisp\)/,
  'AI Chat resuelve el handoff contra su catálogo real');
assert.match(chat, /String\(model\?\.provider \|\| ''\) === providerId/,
  'la resolución prefiere coincidencia exacta de provider');
assert.match(chat, /sameModel\.length === 1 \? sameModel\[0\] : null/,
  'el fallback por model id sólo se acepta cuando es no ambiguo');
assert.match(chat, /await guardarModelo\(String\(resolved\.id\)\)/,
  'la selección usa la persistencia normal de AI Chat');
assert.match(chat, /El modelo .* no está disponible en AI Chat/,
  'un modelo ausente no selecciona silenciosamente otro');
assert.match(chat, /aurora:ai-chat-model-handoff/,
  'AI Chat ya montado también puede consumir el handoff');

console.log('CONTROL_CENTER_LLM_AICHAT_HANDOFF_OK');

// Traspasos de un solo uso entre módulos que NO comparten montaje: el productor
// deja el dato y hace setTab(destino); el destino, al montar, lo consume y lo
// limpia. Antes vivía en sessionStorage -- innecesario: es estado de la misma
// página, dura milisegundos y no debe sobrevivir a un reload. Signals en
// memoria: sin storage del navegador.
import { signal } from '../../store.js';

// { code|path, lang, tab, source } | null   (Notas -> Canvas en AI Chat)
export const canvasHandoff = signal(null);

// { pageId, title } | null                  (card "Conversación en Scratchpad" -> Notas)
export const scratchpadChatHandoff = signal(null);

// { provider, kind, id, uri } | null         (Biblioteca -> Notas)
export const libraryResourceHandoff = signal(null);

// { providerId, providerName, modelId, healthId } | null (Control Center LLM -> AI Chat)
export const aiChatModelHandoff = signal(null);

// Consume el valor de un signal-handoff una sola vez y lo limpia.
export function consumeHandoff(sig) {
  const value = sig.value;
  if (value != null) sig.value = null;
  return value;
}

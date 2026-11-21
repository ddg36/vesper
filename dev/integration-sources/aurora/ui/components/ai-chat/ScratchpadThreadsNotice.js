import { Icon } from '../Icon.js';
import { doc } from '../../modules/scratchpad/scripts/notas.js?v=v44-stale-pageid-guard';

const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;

const MAX = 4;

function subscribeSignal(sig, cb) {
  if (typeof sig?.subscribe === 'function') return sig.subscribe(cb);
  const id = setInterval(() => cb(sig.value), 500);
  return () => clearInterval(id);
}

// Cada nota de Scratchpad tiene su propio hilo (ver chat-dock/) -- este
// aviso no muestra esos mensajes acá (viven en su propia conversación, no
// se mezclan con lo que estés hablando en esta tab), solo ofrece un acceso
// rápido a las notas que ya tienen charla. Clic = ir a esa nota con el
// chat-dock abierto (mismo handoff que usa canvas).
export function ScratchpadThreadsNotice({ onOpen }) {
  const [, forceTick] = useState(0);
  useEffect(() => subscribeSignal(doc, () => forceTick(t => t + 1)), []);

  const pages = (doc.value?.pages || [])
    .filter(p => p.chatId)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, MAX);

  if (!pages.length) return null;

  return html`
    <div class="scratchpad-threads-notice">
      <${Icon} name="note" size=${13}/>
      <span class="scratchpad-threads-notice-label">Conversaciones en Scratchpad:</span>
      ${pages.map(p => html`
        <button key=${p.id} type="button" class="scratchpad-threads-notice-chip" onClick=${() => onOpen?.(p.id)}>
          ${p.title || 'Nota'}
        </button>
      `)}
    </div>
  `;
}

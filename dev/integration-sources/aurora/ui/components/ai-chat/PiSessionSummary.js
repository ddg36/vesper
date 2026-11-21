import { Icon } from '../Icon.js';
import { renderizarContenido } from '../../modules/ai-chat/scripts/chat/renderizar.js';

const html = (...args) => globalThis.html(...args);

export function PiSessionSummary({ message }) {
  const [open, setOpen] = globalThis.preactHooks.useState(false);
  const label = message.role === 'compaction'
    ? `Contexto compactado${message.tokensBefore != null ? ` · ${Number(message.tokensBefore).toLocaleString()} tokens anteriores` : ''}`
    : 'Resumen de la rama';
  return html`
    <div class="">
      <button type="button" class="" aria-expanded=${open} onClick=${() => setOpen(value => !value)}>
        <${Icon} name="compact" size=${14}/> ${label} · ${open ? 'ocultar' : 'mostrar'}
      </button>
      ${open && html`<div class="" dangerouslySetInnerHTML=${{ __html: renderizarContenido(message.content) }}></div>`}
      ${(message._piNotices || []).map(notice => html`
        <div key=${notice.id} class="">
          <${Icon} name="warning" size=${13}/><span>${notice.contenido}</span>
        </div>
      `)}
    </div>
  `;
}

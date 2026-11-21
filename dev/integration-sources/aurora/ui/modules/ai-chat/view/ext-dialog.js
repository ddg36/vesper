import { responderDialogo } from '../../../components/shared/ai-chat-ws.js';
import { Button, Chip, Icon } from '../../../components/index.js';

const html = (...args) => globalThis.html(...args);

export function ExtDialog({ dialogo, valor, onValorChange, onClose }) {
  if (!dialogo) return null;
  const responder = (v) => { responderDialogo(v); onClose(); };
  return html`
    <div class="" onClick=${() => responder(null)}>
      <div class="" onClick=${e => e.stopPropagation()}>
        <div class="">
          <span class="inline-flex gap-2"><${Icon} name="puzzle" size=${16}/> ${dialogo.title || 'Extensión'}</span>
          <${Button} icon="close" iconOnly onClick=${() => responder(null)} title="Cancelar (Esc)" />
        </div>
        <div class="">
          ${dialogo.method === 'select' && html`
            <div class="">
              ${dialogo.options.map(op => html`
                <div key=${op} class="" onClick=${() => responder(op)}>
                  <span class="">${op}</span>
                </div>
              `)}
            </div>
          `}
          ${(dialogo.method === 'input' || dialogo.method === 'editor') && html`
            <textarea
              class=""
              style=${{ width: '100%', minHeight: dialogo.method === 'editor' ? '160px' : '38px',
                        background: 'var(--surface)', border: '1px solid var(--surface3)', borderRadius: '6px',
                        padding: '8px', color: 'var(--text)', font: 'inherit' }}
              placeholder=${dialogo.placeholder}
              value=${valor}
              onInput=${e => onValorChange(e.target.value)}
              autofocus
            />
          `}
        </div>
        ${dialogo.method !== 'select' && html`
          <div class="">
            <${Chip} onClick=${() => responder(null)}>Cancelar<//>
            <${Chip} variant="accent" onClick=${() => responder(valor)}>Confirmar<//>
          </div>
        `}
      </div>
    </div>
  `;
}

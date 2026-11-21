import { MessageEditor } from '../shared/message-editor.js';
import { Button } from '../index.js?v=v2-compact-icon';

const html = (...args) => globalThis.html(...args);
const { useEffect, useRef } = globalThis.preactHooks;

// Browser adaptation of Pi's external editor: return a draft, never send it.
export function PiDraftEditor({ text, onSave, onClose }) {
  const card = useRef(null);
  const previousFocus = useRef(document.activeElement);
  useEffect(() => {
    return () => { if (previousFocus.current?.isConnected) previousFocus.current.focus(); };
  }, []);
  const keydown = event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    if (event.key === 'Tab') {
      const controls = [...card.current.querySelectorAll('button:not(:disabled), textarea:not(:disabled)')];
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  };
  return html`
    <div class="" onKeyDown=${keydown}>
      <div class="" ref=${card} role="dialog" aria-modal="true" aria-label="Editar borrador Pi">
        <div class="">
          <span>Editar borrador Pi</span>
          <${Button} icon="close" iconOnly title="Cerrar editor (Esc)" onClick=${onClose} />
        </div>
        <div class="">
          <${MessageEditor} inicial=${text} preservarTexto=${true} filasMinimas=${12}
            etiqueta="Volver al chat" nota="Guarda el borrador sin enviarlo"
            onGuardar=${onSave} onCancelar=${onClose} />
        </div>
      </div>
    </div>
  `;
}

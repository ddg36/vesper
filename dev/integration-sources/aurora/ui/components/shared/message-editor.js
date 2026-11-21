
// Editor en línea para reescribir un mensaje ya enviado. No sabe nada de
// proveedores ni de relays: recibe texto y devuelve texto. Quien lo usa decide
// qué significa guardar (en la nube es el botón de editar del propio proveedor,
// que rebranchea el hilo y responde de nuevo desde ahí).
const html = (...args) => globalThis.html(...args);
const { useState, useRef, useEffect } = globalThis.preactHooks;

const ALTO_MAX_LINEAS = 14;

export function MessageEditor({
  inicial = '',
  onGuardar,
  onCancelar,
  guardando = false,
  etiqueta = 'Guardar y regenerar',
  nota = '',
  preservarTexto = false,
  filasMinimas = 3,
}) {
  const original = String(inicial || '');
  const [texto, setTexto] = useState(original);
  const ref = useRef(null);

  // El caret al final, no al principio: editar casi siempre es agregar o
  // corregir el final, y arrancar en la posición 0 obliga a un Ctrl+End extra.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) {}
  }, []);

  const limpio = preservarTexto ? texto : texto.trim();
  const puedeGuardar = !guardando && (preservarTexto || (Boolean(limpio) && limpio !== original.trim()));

  const alTeclear = e => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); onCancelar?.(); return; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && puedeGuardar) {
      e.preventDefault();
      onGuardar?.(limpio);
    }
  };

  const filas = Math.min(ALTO_MAX_LINEAS, Math.max(filasMinimas, texto.split('\n').length + 1));

  return html`
    <div class="message-editor mt-2 rounded-xl border overflow-hidden"
      style="border-color:var(--aurora-border); background:color-mix(in srgb, var(--aurora-surface2) 60%, transparent);">
      <textarea
        ref=${ref}
        rows=${filas}
        value=${texto}
        disabled=${guardando}
        onInput=${e => setTexto(e.target.value)}
        onKeyDown=${alTeclear}
        spellcheck="false"
        class="w-full resize-y bg-transparent px-3 py-2 text-sm outline-none"
        style="color:var(--aurora-text); font-family:inherit;"
      ></textarea>
      <div class="flex items-center flex-wrap gap-2 px-3 py-2 border-t"
        style="border-color:color-mix(in srgb, var(--aurora-text) 6%, transparent);">
        <button
          class="text-xs px-2.5 py-1 rounded-md border transition-opacity"
          style=${`border-color:color-mix(in srgb, var(--aurora-accent) 45%, transparent); color:var(--aurora-accent); opacity:${puedeGuardar ? 1 : 0.4}; cursor:${puedeGuardar ? 'pointer' : 'not-allowed'};`}
          disabled=${!puedeGuardar}
          onClick=${() => puedeGuardar && onGuardar?.(limpio)}
        >${guardando ? 'Guardando…' : etiqueta}</button>
        <button
          class="text-xs px-2.5 py-1 rounded-md border"
          style="border-color:var(--aurora-border); color:var(--aurora-text-muted);"
          disabled=${guardando}
          onClick=${() => onCancelar?.()}
        >Cancelar</button>
        <span class="text-[10px] font-mono" style="color:var(--aurora-text-dim);">
          Ctrl+Enter guarda · Esc cancela${nota ? ` · ${nota}` : ''}
        </span>
      </div>
    </div>
  `;
}

export default MessageEditor;

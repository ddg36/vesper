const { html } = globalThis;
const { useEffect } = globalThis.preactHooks;

// Versión declarativa (compuesta, tipo shadcn) de lo que ConfirmDialog.show()
// ya resuelve de forma imperativa en toda Aurora -- misma estética (blur,
// --aurora-border-strong, --aurora-shadow-lg), pero como componente que se
// abre desde el editor/una vista real, controlado por props (sin Context,
// mismo patrón que Accordion).
export function AlertDialog({ open, onOpenChange, children }) {
  useEffect(() => {
    if (!open) return undefined;
    function onKey(e) {
      if (e.key === 'Escape') onOpenChange?.(false);
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  if (!open) return null;
  return html`
    <div class="au-alert-dialog-overlay" onMouseDown=${e => { if (e.target === e.currentTarget) onOpenChange?.(false); }}>
      ${children}
    </div>
  `;
}

export function AlertDialogContent({ children }) {
  return html`<div class="au-alert-dialog-content" role="alertdialog" aria-modal="true">${children}</div>`;
}

export function AlertDialogHeader({ children }) {
  return html`<div class="au-alert-dialog-header">${children}</div>`;
}

export function AlertDialogTitle({ children }) {
  return html`<h3 class="au-alert-dialog-title">${children}</h3>`;
}

export function AlertDialogDescription({ children }) {
  return html`<p class="au-alert-dialog-description">${children}</p>`;
}

export function AlertDialogFooter({ children }) {
  return html`<div class="au-alert-dialog-footer">${children}</div>`;
}

export function AlertDialogCancel({ onClick, children }) {
  return html`<button type="button" class="au-alert-dialog-btn au-alert-dialog-cancel" onClick=${onClick}>${children}</button>`;
}

export function AlertDialogAction({ onClick, danger = false, children }) {
  const cls = ['au-alert-dialog-btn', 'au-alert-dialog-action', danger ? 'is-danger' : ''].filter(Boolean).join(' ');
  return html`<button type="button" class=${cls} onClick=${onClick}>${children}</button>`;
}


const { useState } = globalThis.preactHooks;

export function Demo() {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState('');

  // Fondo decorativo -- sólo para que el efecto vidrio del overlay tenga
  // algo con color detrás para emborronar. En la app real ese "algo" ya
  // existe solo (paneles, texto, íconos); acá el escenario de preview
  // arranca vacío y negro, así que sin esto el blur no se nota.
  return html`
    <div class="au-alert-dialog-demo-scene">
      <div class="au-alert-dialog-demo-deco"></div>
      <button type="button" class="au-alert-dialog-btn au-alert-dialog-action is-danger" onClick=${() => setOpen(true)}>
        Eliminar cuenta
      </button>
      ${result && html`<p style="color:var(--aurora-text-dim);font-size:12.5px;">Último resultado: ${result}</p>`}
      <${AlertDialog} open=${open} onOpenChange=${setOpen}>
        <${AlertDialogContent}>
          <${AlertDialogHeader}>
            <${AlertDialogTitle}>¿Estás seguro?<//>
            <${AlertDialogDescription}>Esta acción no se puede deshacer. Se eliminará tu cuenta y todos tus datos de nuestros servidores para siempre.<//>
          <//>
          <${AlertDialogFooter}>
            <${AlertDialogCancel} onClick=${() => { setOpen(false); setResult('cancelado'); }}>Cancelar<//>
            <${AlertDialogAction} danger onClick=${() => { setOpen(false); setResult('confirmado'); }}>Sí, eliminar<//>
          <//>
        <//>
      <//>
    </div>
  `;
}

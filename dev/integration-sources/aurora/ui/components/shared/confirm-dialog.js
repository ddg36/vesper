// Reemplazo de window.confirm()/alert()/prompt() con la estética de Aurora.
// Mismo patrón imperativo que Toast (toast.js): se auto-monta al body, sin
// wiring en app.js.
// - Confirmar/cancelar: if (!(await ConfirmDialog.show({ title, message }))) return;
// - Aviso simple (sin cancelar):  await ConfirmDialog.show({ message, cancelLabel: null });
// - Texto libre (reemplaza prompt()): resuelve con el string, o null si cancela.
//     const nombre = await ConfirmDialog.show({ message, input: { placeholder, value } });
export const ConfirmDialog = {
  show({ title = 'Confirmar', message = '', confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false, input = null } = {}) {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:99998;display:grid;place-items:center;padding:18px;background:color-mix(in srgb,var(--aurora-bg) 72%,transparent);backdrop-filter:blur(4px);';

      const card = document.createElement('div');
      card.style.cssText = 'width:min(340px,100%);padding:20px;border:1px solid var(--aurora-border-strong);border-radius:var(--aurora-radius-lg);background:var(--aurora-surface);box-shadow:var(--aurora-shadow-lg);';

      const h = document.createElement('h3');
      h.textContent = title;
      h.style.cssText = 'margin:0 0 8px;color:var(--aurora-text);font-size:14px;font-weight:680;';

      const p = document.createElement('p');
      p.textContent = message;
      p.style.cssText = `margin:0 0 ${input ? 10 : 16}px;color:var(--aurora-text-muted);font-size:12px;line-height:1.5;white-space:pre-line;`;

      let field = null;
      if (input) {
        field = document.createElement(input.multiline ? 'textarea' : 'input');
        if (!input.multiline) field.type = 'text';
        field.value = input.value || '';
        field.placeholder = input.placeholder || '';
        field.style.cssText = `width:100%;box-sizing:border-box;margin:0 0 16px;padding:7px 9px;border:1px solid var(--aurora-border);border-radius:var(--aurora-radius-sm);background:var(--aurora-surface-1);color:var(--aurora-text);font-size:12px;${input.multiline ? 'min-height:150px;resize:vertical;font-family:monospace;' : ''}`;
      }

      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

      const hasCancel = cancelLabel !== null;
      const btnCancel = hasCancel ? document.createElement('button') : null;
      if (btnCancel) {
        btnCancel.type = 'button';
        btnCancel.textContent = cancelLabel;
        btnCancel.style.cssText = 'padding:7px 12px;border:1px solid var(--aurora-border);border-radius:var(--aurora-radius-sm);background:var(--aurora-surface-2);color:var(--aurora-text-muted);font-size:11px;cursor:pointer;';
      }

      const btnConfirm = document.createElement('button');
      btnConfirm.type = 'button';
      btnConfirm.textContent = confirmLabel;
      const tone = danger ? 'var(--aurora-error)' : 'var(--aurora-accent)';
      btnConfirm.style.cssText = `padding:7px 12px;border:1px solid color-mix(in srgb,${tone} 50%,var(--aurora-border));border-radius:var(--aurora-radius-sm);background:color-mix(in srgb,${tone} 14%,var(--aurora-surface-1));color:${tone};font-size:11px;font-weight:600;cursor:pointer;`;

      const resultFor = (ok) => (input ? (ok ? field.value : null) : ok);

      const close = (ok) => {
        overlay.remove();
        document.removeEventListener('keydown', onKey);
        resolve(resultFor(ok));
      };
      const onKey = (e) => {
        if (e.key === 'Escape') close(false);
        if (e.key === 'Enter' && (!input?.multiline || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          close(true);
        }
      };

      if (btnCancel) btnCancel.onclick = () => close(false);
      btnConfirm.onclick = () => close(true);
      overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(false); });
      document.addEventListener('keydown', onKey);

      if (btnCancel) row.append(btnCancel);
      row.append(btnConfirm);
      card.append(h, p);
      if (field) card.append(field);
      card.append(row);
      overlay.append(card);
      document.body.appendChild(overlay);
      (field || btnConfirm).focus();
      if (field) field.select();
    });
  },
};

globalThis.ConfirmDialog = ConfirmDialog;

let _cont = null;

function ensureCont() {
  if (_cont && document.body.contains(_cont)) return _cont;
  _cont = document.createElement('div');
  // Arriba a la derecha, chips chicos, sin fondo/backdrop -- para avisos
  // pasivos (listo, permiso concedido, etc). No compite con ConfirmDialog
  // (centrado, con backdrop), que sigue siendo para decisiones bloqueantes.
  _cont.style.cssText = 'position:fixed;top:12px;right:12px;z-index:99999;display:flex;flex-direction:column;gap:6px;align-items:flex-end;pointer-events:none;';
  document.body.appendChild(_cont);
  return _cont;
}

const COLORES = {
  info:    'var(--aurora-accent, #8b5cf6)',
  error:   'var(--aurora-error, #ef4444)',
  warning: 'var(--aurora-warning, #f59e0b)',
  success: 'var(--aurora-success, #22c55e)',
};

export const Toast = {
  show(msg, tipo = 'info', ms = 2000) {
    const cont = ensureCont();
    const el = document.createElement('div');
    el.textContent = msg;
    el.style.cssText = `background:var(--aurora-surface-2, #1a1a24);color:var(--aurora-text, #e5e5ea);border:1px solid ${COLORES[tipo] || COLORES.info};border-radius:8px;padding:6px 14px;font-size:12px;box-shadow:0 4px 16px rgba(0,0,0,.4);opacity:0;transition:opacity .15s;max-width:70vw;`;
    cont.appendChild(el);
    requestAnimationFrame(() => { el.style.opacity = '1'; });
    setTimeout(() => {
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 200);
    }, ms);
  },
  setStatus(msg, ms = 2000) {
    const tipo = /^⚠|^✗|error/i.test(String(msg)) ? 'warning' : 'info';
    Toast.show(msg, tipo, ms);
  },
};

globalThis.Toast = Toast;

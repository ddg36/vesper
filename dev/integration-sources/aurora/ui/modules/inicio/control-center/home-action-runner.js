import { ConfirmDialog } from '../../../components/shared/confirm-dialog.js';

export const HOME_ACTION_RISKS = Object.freeze({
  READ: 'read',
  WRITE: 'write',
  IRREVERSIBLE: 'irreversible',
});

function riskOf(action) {
  const value = String(action?.risk || HOME_ACTION_RISKS.READ).toLowerCase();
  return Object.values(HOME_ACTION_RISKS).includes(value) ? value : HOME_ACTION_RISKS.READ;
}

function actionLabel(action) {
  return String(action?.label || action?.title || action?.type || 'acción').trim();
}

async function gateAction(action, options = {}) {
  if (options.skipRiskGate === true) return { ok: true };
  const risk = riskOf(action);
  if (risk === HOME_ACTION_RISKS.READ) return { ok: true };

  // options.ui es un seam de inyeccion (tests, hosts alternativos); sin eso
  // el gate NO debe caer en window.confirm/prompt nativos -- se usa el
  // dialogo propio de Aurora, que ademas es async (hay que await).
  const ui = options.ui || null;
  if (risk === HOME_ACTION_RISKS.WRITE) {
    const confirmed = options.confirmed === true || (ui
      ? ui.confirm?.(`Aurora quiere ejecutar:\n\n${actionLabel(action)}\n\nEsta acción modifica estado. ¿Continuar?`) === true
      : await ConfirmDialog.show({ title: 'Confirmar acción', message: `Aurora quiere ejecutar:\n\n${actionLabel(action)}\n\nEsta acción modifica estado. ¿Continuar?`, confirmLabel: 'Continuar' }));
    return confirmed ? { ok: true } : { ok: false, cancelled: true, risk };
  }

  if (options.confirmed === true) return { ok: true };
  const phrase = String((ui
    ? ui.prompt?.(`Acción irreversible:\n\n${actionLabel(action)}\n\nEscribe CONFIRMAR para continuar:`)
    : await ConfirmDialog.show({ title: 'Acción irreversible', message: `Acción irreversible:\n\n${actionLabel(action)}\n\nEscribe CONFIRMAR para continuar:`, confirmLabel: 'Continuar', danger: true, input: {} })) || '').trim();
  return phrase === 'CONFIRMAR' ? { ok: true } : { ok: false, cancelled: true, risk };
}

function disposition(options = {}) {
  const value = String(options.disposition || 'current');
  return ['current', 'new-tab', 'background'].includes(value) ? value : 'current';
}

function capabilityActionDescriptor(action, services) {
  const capability = services.capabilityRegistry?.get?.(action?.capabilityId);
  if (!capability) throw new Error(`Capability desconocida: ${action?.capabilityId || '(vacía)'}`);
  const descriptor = (capability.actions || []).find(item => item.id === action?.actionId);
  if (!descriptor) throw new Error(`Acción desconocida para ${capability.id}: ${action?.actionId || '(vacía)'}`);
  return {
    ...descriptor,
    payload: { ...(descriptor.payload || {}), ...(action.payload || {}) },
  };
}

export async function runHomeAction(action, services = {}, options = {}) {
  if (!action || typeof action !== 'object') throw new TypeError('HomeAction debe ser un objeto');

  if (action.type === 'capability.invoke') {
    return runHomeAction(capabilityActionDescriptor(action, services), services, options);
  }

  const gate = await gateAction(action, options);
  if (!gate.ok) return gate;

  const mode = disposition(options);
  const payload = action.payload && typeof action.payload === 'object' ? action.payload : {};

  switch (action.type) {
    case 'module.open': {
      const moduleId = String(payload.moduleId || '');
      if (!moduleId) throw new Error('moduleId requerido');
      if (mode === 'new-tab' || mode === 'background') {
        return services.openModuleInTab?.(moduleId, { instanceId: payload.instanceId || '', background: mode === 'background' });
      }
      return services.activateModule?.(moduleId, { instanceId: payload.instanceId || '' });
    }

    case 'continuity.open': {
      const item = payload.item || payload;
      if (mode === 'new-tab' || mode === 'background') return services.openContinuityItemInTab?.(item, mode === 'background');
      return services.openContinuityItem?.(item);
    }

    case 'browser.focus-tab': {
      const tabId = Number(payload.tabId);
      if (!Number.isInteger(tabId)) throw new Error('tabId inválido');
      if (mode !== 'current' && payload.url) return services.openUrl?.(payload.url, true);
      return services.focusBrowserTab?.(tabId);
    }

    case 'browser.restore-session':
      return services.browserRequest?.({ type: 'HOME_RESTORE_SESSION', sessionId: String(payload.sessionId || '') });

    case 'browser.search-web':
      return services.browserRequest?.({
        type: 'HOME_WEB_SEARCH',
        query: String(payload.query || ''),
        // Desde el side panel, "actual" significa la superficie de Home, no
        // la página que el usuario está mirando: abrir una tab evita pisarla.
        disposition: mode === 'current' && services.surfaceKind === 'newtab' ? 'current' : 'new',
      });

    case 'browser.new-tab':
      return services.newBrowserTab?.();

    case 'url.open':
      return services.openUrl?.(String(payload.url || ''), mode !== 'current');

    case 'command.execute':
      return services.executeCommand?.(String(payload.commandId || ''), payload.input || {});

    case 'home.refresh-browser':
      return services.refreshBrowser?.();

    case 'home.refresh-capabilities':
      return services.refreshCapabilities?.();

    case 'instances.cleanup': {
      const moduleId = String(payload.moduleId || '');
      return services.cleanupInstances?.(moduleId);
    }

    case 'notice':
      services.setNotice?.(String(payload.message || actionLabel(action)));
      return { ok: true };

    default:
      throw new Error(`HomeAction no soportada: ${action.type || '(vacía)'}`);
  }
}

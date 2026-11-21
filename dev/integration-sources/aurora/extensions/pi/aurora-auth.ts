const activeLogins = new WeakMap<object, AbortController>();

export function cancelNativeAuth(runtime: object) {
  activeLogins.get(runtime)?.abort(new Error('Autenticación cancelada'));
}

// Keep credentials inside Pi's runtime; return only provider metadata to Aurora.
export async function nativeAuth(runtime: any, request: any, ui: any) {
  if (!runtime?.getProviders || !runtime?.login || !runtime?.listCredentials) {
    throw new Error('Esta versión de Pi no expone el gestor de autenticación requerido');
  }
  if (request.operation === 'login') {
    const provider = runtime.getProviders().find((p: any) => p.id === request.provider);
    const method = request.authType || 'api_key';
    if (!['api_key', 'oauth'].includes(method) || !provider?.auth?.[method === 'oauth' ? 'oauth' : 'apiKey']) {
      throw new Error('Método de autenticación no disponible');
    }
    if (activeLogins.has(runtime)) throw new Error('Ya hay una autenticación en curso');
    const controller = new AbortController();
    activeLogins.set(runtime, controller);
    const timer = setTimeout(() => controller.abort(new Error('La autenticación agotó el tiempo de espera')), 300000);
    const publish = (event: any) => ui.setStatus('aurora-auth-event', JSON.stringify({ provider: provider.name, ...event }));
    publish({ type: 'start', authType: method });
    try {
    await runtime.login(provider.id, method, {
      signal: controller.signal,
      prompt: async (prompt: any) => {
        const signal = prompt.signal ? AbortSignal.any([controller.signal, prompt.signal]) : controller.signal;
        const waitForInput = async (pending: Promise<any>) => {
          let onAbort: () => void;
          const aborted = new Promise<never>((_, reject) => {
            onAbort = () => {
              publish({ type: 'prompt_closed' });
              reject(new Error('Solicitud de autenticación cancelada'));
            };
            if (signal.aborted) onAbort();
            else signal.addEventListener('abort', onAbort, { once: true });
          });
          try { return await Promise.race([pending, aborted]); }
          finally { signal.removeEventListener('abort', onAbort!); }
        };
        if (prompt.type === 'select') {
          const labels = prompt.options.map((o: any) => `${o.label} (${o.id})`);
          const value = await waitForInput(ui.select(prompt.message, labels));
          if (value === undefined) throw new Error('Autenticación cancelada');
          return prompt.options[labels.indexOf(value)].id;
        }
        ui.setStatus('aurora-auth-secret', prompt.type === 'secret' ? 'true' : 'false');
        try {
          const value = await waitForInput(ui.input(prompt.message, prompt.placeholder || ''));
          if (value === undefined) throw new Error('Autenticación cancelada');
          return value;
        } finally { ui.setStatus('aurora-auth-secret', 'false'); }
      },
      notify: (event: any) => {
        // Auth events contain user-facing instructions, never credentials.
        if (event.type === 'auth_url') publish({ type: event.type, url: event.url, instructions: event.instructions });
        else if (event.type === 'device_code') publish({ type: event.type, userCode: event.userCode, verificationUri: event.verificationUri });
        else if (event.type === 'info') publish({ type: event.type, message: event.message, links: event.links });
        else if (event.type === 'progress') publish({ type: event.type, message: event.message });
      },
    });
    } finally {
      controller.abort();
      clearTimeout(timer);
      activeLogins.delete(runtime);
      publish({ type: 'end' });
    }
  } else if (request.operation === 'logout') {
    const stored = await runtime.listCredentials({ signal: AbortSignal.timeout(15000) });
    if (!stored.some((c: any) => c.providerId === request.provider)) throw new Error('No hay credencial guardada para este proveedor');
    await runtime.logout(request.provider, { signal: AbortSignal.timeout(15000) });
  }
  const credentials = await runtime.listCredentials({ signal: AbortSignal.timeout(15000) });
  return { providers: runtime.getProviders().map((provider: any) => ({
    id: provider.id, name: provider.name,
    apiKey: Boolean(provider.auth.apiKey), oauth: Boolean(provider.auth.oauth),
    stored: credentials.find((c: any) => c.providerId === provider.id)?.type || null,
  })).sort((a: any, b: any) => a.name.localeCompare(b.name)),
    completed: ['login', 'logout'].includes(request.operation) ? request.operation : null };
}

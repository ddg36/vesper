// Credentials stay inside Pi's runtime (Pi writes auth.json in its agent dir);
// only provider metadata goes back to vesper.

const activeLogins = new WeakMap<object, AbortController>();
const LOGIN_TIMEOUT_MS = 300_000;
const STORE_TIMEOUT_MS = 15_000;

export function cancelNativeAuth(runtime: object) {
  activeLogins.get(runtime)?.abort(new Error('auth.cancelled'));
}

export async function nativeAuth(runtime: any, request: any, ui: any) {
  if (!runtime?.getProviders || !runtime?.login || !runtime?.listCredentials) {
    throw new Error('auth.unsupported_pi_version');
  }
  if (request.operation === 'login') {
    const provider = runtime.getProviders().find((p: any) => p.id === request.provider);
    const method = request.authType || 'api_key';
    if (!['api_key', 'oauth'].includes(method) || !provider?.auth?.[method === 'oauth' ? 'oauth' : 'apiKey']) {
      throw new Error('auth.method_unavailable');
    }
    if (activeLogins.has(runtime)) throw new Error('auth.login_in_progress');
    const controller = new AbortController();
    activeLogins.set(runtime, controller);
    const timer = setTimeout(() => controller.abort(new Error('auth.timeout')), LOGIN_TIMEOUT_MS);
    const publish = (event: any) => ui.setStatus('vesper-auth-event', JSON.stringify({ provider: provider.name, ...event }));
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
                reject(new Error('auth.cancelled'));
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
            if (value === undefined) throw new Error('auth.cancelled');
            return prompt.options[labels.indexOf(value)].id;
          }
          // Tells the UI to mask the next input dialog.
          ui.setStatus('vesper-auth-secret', prompt.type === 'secret' ? 'true' : 'false');
          try {
            const value = await waitForInput(ui.input(prompt.message, prompt.placeholder || ''));
            if (value === undefined) throw new Error('auth.cancelled');
            return value;
          } finally { ui.setStatus('vesper-auth-secret', 'false'); }
        },
        notify: (event: any) => {
          // Auth events carry user-facing instructions, never credentials.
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
    const stored = await runtime.listCredentials({ signal: AbortSignal.timeout(STORE_TIMEOUT_MS) });
    if (!stored.some((c: any) => c.providerId === request.provider)) throw new Error('auth.no_stored_credential');
    await runtime.logout(request.provider, { signal: AbortSignal.timeout(STORE_TIMEOUT_MS) });
  } else if (request.operation !== 'list') {
    throw new Error('auth.unknown_operation');
  }
  const credentials = await runtime.listCredentials({ signal: AbortSignal.timeout(STORE_TIMEOUT_MS) });
  return {
    providers: runtime.getProviders().map((provider: any) => ({
      id: provider.id,
      name: provider.name,
      apiKey: Boolean(provider.auth.apiKey),
      oauth: Boolean(provider.auth.oauth),
      stored: credentials.find((c: any) => c.providerId === provider.id)?.type || null,
    })).sort((a: any, b: any) => a.name.localeCompare(b.name)),
    completed: ['login', 'logout'].includes(request.operation) ? request.operation : null,
  };
}

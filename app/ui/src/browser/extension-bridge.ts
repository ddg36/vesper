// The iframe never reads Chrome storage or receives the extension bearer token.
// The extension parent authenticates its own requests with Vesper on our behalf.
import { ApiError, setApiTransport } from '../api';

const CHANNEL = 'vesper-browser-v1';
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
const pending = new Map<number, { resolve: (value: any) => void; reject: (err: Error) => void; timeout: ReturnType<typeof setTimeout> }>();
let nextId = 0;
let parentOrigin = '';
let readyResolve!: () => void;
const ready = new Promise<void>(resolve => { readyResolve = resolve; });

window.addEventListener('message', event => {
  if (event.source !== window.parent || !EXTENSION_ORIGIN.test(event.origin)) return;
  const data = event.data;
  if (!data || data.channel !== CHANNEL || typeof data !== 'object') return;
  if (data.kind === 'init') {
    // Once established, no other extension origin can take over this view.
    if (!parentOrigin) { parentOrigin = event.origin; readyResolve(); }
    return;
  }
  if (!parentOrigin || event.origin !== parentOrigin || data.kind !== 'reply'
      || !Number.isSafeInteger(data.id)) return;
  const active = pending.get(data.id);
  if (!active) return;
  pending.delete(data.id);
  clearTimeout(active.timeout);
  if (data.ok) active.resolve(data.data);
  else active.reject(new ApiError(typeof data.error === 'string' ? data.error : 'backend.unreachable', undefined, data.status));
});

export async function extensionRequest<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (window.parent === window) throw new ApiError('extension.unavailable');
  await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(new ApiError('extension.unavailable')), 5000))]);
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new ApiError('backend.unreachable'));
    }, action === 'capture.youtube' ? 45000 : 20000);
    pending.set(id, { resolve, reject, timeout });
    window.parent.postMessage({ channel: CHANNEL, kind: 'request', id, action, payload }, parentOrigin);
  });
}

// Dynamic module imports can finish after iframe.onload: tell the parent
// the handler exists before requesting the first authenticated message.
if (window.parent !== window) {
  window.parent.postMessage({ channel: CHANNEL, kind: 'ready' }, '*');
}

// Share the actual Scratchpad components with the desktop, not a compiled copy.
setApiTransport(async <T>(path: string, init: RequestInit) => {
  const raw = init.body;
  let body: string | null = null;
  let bytes: number[] | undefined;
  if (typeof raw === 'string') body = raw;
  else if (raw instanceof Blob) {
    if (raw.size > 8 * 1024 * 1024) throw new ApiError('request.too_large');
    bytes = [...new Uint8Array(await raw.arrayBuffer())];
  } else if (raw != null) throw new ApiError('request.unsupported_body');
  return extensionRequest<T>('api', { path, method: init.method || 'GET', body, bytes });
});

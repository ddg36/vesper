// HTTP helper shared by every module: `api()` throws `ApiError` with the
// backend's stable error code.

export class ApiError extends Error {
  readonly code: string;
  readonly detail?: string;
  readonly status?: number;

  constructor(code: string, detail?: string, status?: number) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ApiError';
    this.code = code;
    this.detail = detail;
    this.status = status;
  }
}

// Extension-owned surfaces can reuse Vesper views with an authenticated transport.
// The desktop app keeps its existing same-origin fetch path unchanged.
type ApiTransport = <T>(path: string, init: RequestInit) => Promise<T>;
let externalTransport: ApiTransport | null = null;
export function setApiTransport(transport: ApiTransport | null) { externalTransport = transport; }

export function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
  return request(path, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** POST a file as the raw body (the backend reads its type from the bytes). */
export function upload<T>(path: string, file: Blob): Promise<T> {
  return request(path, { method: 'POST', body: file });
}

// A GET the backend could not take (it is restarting: a rebuild, an update) is asked again for
// about half a minute before it fails; anything else never is (it may have been done already).
const RETRY_MS = [1000, 2000, 3000, 5000, 8000, 10000];

async function request<T>(path: string, init: RequestInit, tried = (init.method ?? 'GET') === 'GET' ? 0 : RETRY_MS.length): Promise<T> {
  try {
    return await once<T>(path, init);
  } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'backend.unreachable' || tried >= RETRY_MS.length) throw e;
    await new Promise(r => setTimeout(r, RETRY_MS[tried]));
    return request<T>(path, init, tried + 1);
  }
}

async function once<T>(path: string, init: RequestInit): Promise<T> {
  if (externalTransport) return externalTransport<T>(path, init);
  const res = await fetch(`/api${path}`, init).catch(() => {
    throw new ApiError('backend.unreachable');
  });
  if (!res.ok) {
    // A received HTTP response proves the request reached *some* server.
    // Do not disguise 413 (large image/video) or 4xx/5xx as a connection loss.
    const body = await res.text().catch(() => '');
    let data: { error?: unknown; detail?: unknown } | null = null;
    try { data = JSON.parse(body); } catch { /* Proxy/HTTP server may return plain text or HTML. */ }
    if (data && typeof data.error === 'string' && data.error) {
      throw new ApiError(data.error, typeof data.detail === 'string' ? data.detail : undefined, res.status);
    }
    if (res.status === 413) {
      throw new ApiError('request.too_large', 'Imagen o vídeo demasiado grande para la subida (HTTP 413).', 413);
    }
    // Vite's proxy can return an empty/HTML 5xx response. Preserve the
    // status without claiming the backend was definitively unreachable.
    const plain = !/^\s*</.test(body) ? body.trim().slice(0, 240) : '';
    const message = plain || `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;
    throw new ApiError(`http.${res.status}`, message, res.status);
  }
  return await res.json().catch(() => null) as T;
}


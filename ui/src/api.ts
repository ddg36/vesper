// HTTP helper shared by every module: `api()` throws `ApiError` with the
// backend's stable error code.

export class ApiError extends Error {
  constructor(public code: string, public detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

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

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init).catch(() => {
    throw new ApiError('backend.unreachable');
  });
  const data = await res.json().catch(() => null);
  // The backend always answers errors with {error}; anything else (the Vite
  // proxy's empty 500, a gateway page) means it was never reached.
  if (!res.ok) throw data?.error ? new ApiError(data.error, data.detail) : new ApiError('backend.unreachable');
  return data as T;
}


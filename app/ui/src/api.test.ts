import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, ApiError } from './api.ts';

// Tests use mocked HTTP responses. They do not contact ComfyUI.
test('Cinema 413 reports a size error, never backend.unreachable', async () => {
  const previous = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response('Failed to buffer the request body: length limit exceeded', { status: 413 });
  }) as typeof fetch;
  try {
    await assert.rejects(api('/comfyui/cinema/generate', { mode: 'i2v' }),
      (e: unknown) => e instanceof ApiError && e.code === 'request.too_large' &&
        e.status === 413 && /grande/i.test(e.detail ?? ''));
    assert.equal(calls, 1, 'POST is not automatically retried');
  } finally { globalThis.fetch = previous; }
});
test('structured API errors retain their code, detail and status', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ error: 'cinema.comfy_rejected', detail: 'Invalid UNET model' }),
    { status: 502, headers: { 'content-type': 'application/json' } },
  )) as typeof fetch;
  try {
    await assert.rejects(api('/comfyui/cinema/generate', { mode: 'i2v' }),
      (e: unknown) => e instanceof ApiError && e.code === 'cinema.comfy_rejected' &&
        e.status === 502 && e.detail === 'Invalid UNET model');
  } finally { globalThis.fetch = previous; }
});
test('HTML and plain text HTTP errors do not look like connection failures', async () => {
  const previous = globalThis.fetch;
  try {
    for (const [status, message] of [[500, '<html>Internal error</html>'], [400, 'Bad request']] as const) {
      globalThis.fetch = (async () => new Response(message, { status })) as typeof fetch;
      await assert.rejects(api('/comfyui/cinema/generate', { mode: 'i2v' }),
        (e: unknown) => e instanceof ApiError && e.code === 'http.' + status &&
          e.status === status && !e.message.includes('<html>'));
    }
  } finally { globalThis.fetch = previous; }
});
test('true network failures still return backend.unreachable', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError('Connection refused'); }) as typeof fetch;
  try {
    await assert.rejects(api('/comfyui/cinema/generate', { mode: 'i2v' }),
      (e: unknown) => e instanceof ApiError && e.code === 'backend.unreachable');
  } finally { globalThis.fetch = previous; }
});
test('successful JSON responses are unchanged', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"status":"queued","comfy_prompt_id":"abc"}', { status: 200 })) as typeof fetch;
  try {
    const data = await api<{ status: string; comfy_prompt_id: string }>('/comfyui/cinema/generate', { mode: 'i2v' });
    assert.equal(data.comfy_prompt_id, 'abc');
  } finally { globalThis.fetch = previous; }
});

import assert from 'node:assert/strict';
import { ensureLocalVoiceReady, silentVoiceProbe, voiceStartError } from './dictationPreflight.ts';

const wav = new DataView(await silentVoiceProbe().arrayBuffer());
assert.equal(silentVoiceProbe().type, 'audio/wav');
assert.equal(wav.getUint32(24, true), 16_000);
assert.equal(wav.getUint16(22, true), 1);
assert.equal(wav.getUint16(34, true), 16);
assert.equal(wav.getUint32(40, true), 64_000);
const controller = new AbortController();

// New backend has already run real inference and must not get a second probe.
let freshCalls = 0;
const prepared = await ensureLocalVoiceReady('es-ES', 'accurate', controller.signal, (async (url, opts) => {
  freshCalls++;
  assert.equal(String(url), '/api/ai-chat/voice/prepare?language=es-ES&profile=accurate');
  assert.equal(opts?.signal, controller.signal);
  return { ok: true, json: async () => ({ ready: true, checked: 'inference', model: 'moonshine-v2-small-streaming-es' }) } as Response;
}) as typeof fetch);
assert.equal(freshCalls, 1);
assert.deepEqual(prepared, { model: 'moonshine-v2-small-streaming-es' });

// Legacy server reports "ready" even if inference itself fails. The browser
// must block microphone access after the failed synthetic WAV transcription.
let legacyCalls = 0;
const legacy = async (url: string | URL | Request, opts?: RequestInit): Promise<Response> => {
  legacyCalls++;
  if (legacyCalls === 1) {
    assert.equal(String(url), '/api/ai-chat/voice/prepare?language=en-US&profile=accurate');
    return { ok: true, json: async () => ({ ready: true }) } as Response;
  }
  assert.equal(String(url), '/api/ai-chat/voice/transcribe?language=en-US&profile=accurate');
  assert.equal(opts?.method, 'POST');
  assert.equal(opts?.signal, controller.signal);
  assert.equal((opts?.body as Blob)?.type, 'audio/wav');
  return { ok: false, json: async () => ({ error: 'voice.transcribe_failed' }) } as Response;
};
await assert.rejects(ensureLocalVoiceReady('en-US', 'accurate', controller.signal, legacy as typeof fetch), /voice.preflight_failed/);
assert.equal(legacyCalls, 2);

let works = 0;
await ensureLocalVoiceReady('es-ES', 'accurate', controller.signal, (async () => {
  works++;
  return works === 1
    ? { ok: true, json: async () => ({ ready: true }) } as Response
    : { ok: true, json: async () => ({ text: '' }) } as Response;
}) as typeof fetch);
assert.equal(works, 2);
const unavailable = async () => ({ ok: false, json: async () => ({ error: 'voice.engine_missing' }) }) as Response;
await assert.rejects(ensureLocalVoiceReady('es-ES', 'accurate', controller.signal, unavailable as typeof fetch), /voice.engine_missing/);
const network = async (): Promise<Response> => { throw new TypeError('offline'); };
await assert.rejects(ensureLocalVoiceReady('es-ES', 'accurate', controller.signal, network as typeof fetch), /voice.service_unavailable/);
const cancelled = new AbortController();
cancelled.abort();
await assert.rejects(ensureLocalVoiceReady('es-ES', 'accurate', cancelled.signal, network as typeof fetch), /voice.worker_start_timeout/);
assert.equal(voiceStartError(new Error('voice.preflight_failed')), 'preflight-failed');
assert.equal(voiceStartError(new Error('voice.engine_missing')), 'engine-missing');
assert.equal(voiceStartError(new Error('voice.worker_start_timeout')), 'worker-start-timeout');
assert.equal(voiceStartError(Object.assign(new Error('denied'), { name: 'NotAllowedError' })), 'not-allowed');
console.log('engine and real inference preflight ok');

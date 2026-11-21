import assert from 'node:assert/strict';
import { transcribeSavedRecording } from './dictationAudio.ts';

const recording = { blob: new Blob([new Uint8Array([82, 73, 70, 70, 7])], { type: 'audio/wav' }), locale: 'es-ES', profile: 'accurate' as const };
const seen: Blob[] = [];
const controller = new AbortController();
let count = 0;
const send = async (url: string | URL | Request, options?: RequestInit) => {
  assert.equal(String(url), '/api/ai-chat/voice/transcribe?language=es-ES&profile=accurate');
  assert.equal(options?.method, 'POST');
  assert.equal(options?.signal, controller.signal);
  assert.equal((options?.headers as Record<string, string>)['content-type'], 'audio/wav');
  seen.push(options?.body as Blob);
  return ++count === 1
    ? { ok: false, json: async () => ({ error: 'voice.transcribe_failed' }) } as Response
    : { ok: true, json: async () => ({ text: '  Hola, Vesper  ' }) } as Response;
};
await assert.rejects(transcribeSavedRecording(recording, controller.signal, send as typeof fetch), /voice.transcribe_failed/);
assert.equal(await transcribeSavedRecording(recording, controller.signal, send as typeof fetch), 'Hola, Vesper');
assert.equal(seen.length, 2);
assert.strictEqual(seen[0], recording.blob);
assert.strictEqual(seen[1], recording.blob, 'retry sends the same original WAV, with no new capture');
console.log('recording retry reuses original WAV');

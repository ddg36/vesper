// Dictation must verify actual local WAV transcription BEFORE opening the mic.
// A legacy backend may report { ready: true } after loading the model, then
// still fail on every recording. We probe inference for that backend as well.

/** Valid two-second, 16kHz mono PCM WAV containing only silence. No user data. */
export function silentVoiceProbe(): Blob {
  const samples = 16_000 * 2;
  const bytes = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(bytes);
  const ascii = (at: number, word: string) => {
    for (let i = 0; i < word.length; i++) view.setUint8(at + i, word.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples * 2, true);
  return new Blob([bytes], { type: 'audio/wav' });
}

export async function ensureLocalVoiceReady(
  language: string, profile: 'accurate' | 'fast', signal: AbortSignal,
  send: typeof fetch = fetch,
): Promise<{ model: string | null }> {
  let response: Response;
  try {
    response = await send('/api/ai-chat/voice/prepare?language=' + encodeURIComponent(language) + '&profile=' + profile, {
      method: 'POST', signal,
    });
  } catch (cause) {
    if (signal.aborted) throw new Error('voice.worker_start_timeout');
    throw new Error('voice.service_unavailable');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ready !== true) {
    throw new Error(typeof result?.error === 'string' ? result.error : 'voice.engine_unavailable');
  }
  // Current backend already verified Moonshine decode/inference in prepare().
  if (result?.checked === 'inference') return { model: typeof result.model === 'string' ? result.model : null };

  // Old backend only checks model startup: verify inference from the browser,
  // too. A failure prevents recording rather than losing the person's speech.
  let probe: Response;
  try {
    probe = await send('/api/ai-chat/voice/transcribe?language=' + encodeURIComponent(language) + '&profile=' + profile, {
      method: 'POST', headers: { 'content-type': 'audio/wav' },
      body: silentVoiceProbe(), signal,
    });
  } catch (cause) {
    if (signal.aborted) throw new Error('voice.worker_start_timeout');
    throw new Error('voice.service_unavailable');
  }
  if (!probe.ok) throw new Error('voice.preflight_failed');
  const decoded = await probe.json().catch(() => null);
  if (typeof decoded?.text !== 'string') throw new Error('voice.preflight_failed');
  return { model: typeof decoded.model === 'string' ? decoded.model : null };
}

/** Preserve backend error codes for specific error messages. */
export const voiceStartError = (cause: unknown): string => {
  const error = cause as Error | undefined;
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') return 'not-allowed';
  if (error?.name === 'NotFoundError' || error?.name === 'NotReadableError' || error?.name === 'OverconstrainedError') return 'audio-capture';
  const code = error?.message ?? '';
  return code.startsWith('voice.') ? code.slice(6).replace(/_/g, '-') : 'audio-capture';
};

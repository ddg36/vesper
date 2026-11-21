// Retry must submit the exact same PCM recording, not open the microphone again.
export type SavedRecording = { blob: Blob; locale: string; profile: 'accurate' | 'fast' };

export async function transcribeSavedRecording(
  recording: SavedRecording, signal: AbortSignal,
  send: typeof fetch = fetch,
): Promise<string> {
  const response = await send('/api/ai-chat/voice/transcribe?language=' + encodeURIComponent(recording.locale) + '&profile=' + recording.profile, {
    method: 'POST', headers: { 'content-type': 'audio/wav' },
    body: recording.blob, signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error ?? 'voice.transcribe_failed');
  return String(result?.text ?? '').trim();
}

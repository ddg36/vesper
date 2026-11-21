// Shared request channel for the existing Music player.
// Other tabs may request playback, but Music owns the audio element, queue,
// DSP settings, media session and the Notifications music widget.
export interface MusicPlaybackRequest {
  path: string;
  playlist?: string[];
}

let pending: MusicPlaybackRequest | null = null;
const EVENT = 'vesper:music_request';

export function requestMusicPlayback(request: MusicPlaybackRequest) {
  if (!request.path) return;
  pending = request;
  window.dispatchEvent(new Event(EVENT));
}

export function takeMusicPlayback(): MusicPlaybackRequest | null {
  const request = pending;
  pending = null;
  return request;
}

export function onMusicPlayback(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

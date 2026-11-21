/** A per-user ComfyUI URL, independent from the browser origin. */
export function comfyWebSocketUrl(serverUrl: string, clientId: string): string {
  const base = new URL(serverUrl.endsWith('/') ? serverUrl : serverUrl + '/');
  if (!['http:', 'https:'].includes(base.protocol)) throw new Error('Invalid ComfyUI URL');
  const socket = new URL('ws', base);
  socket.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  socket.searchParams.set('clientId', clientId);
  return socket.href;
}
